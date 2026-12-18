import { hash } from "bcryptjs";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { buildStatement, payableNowCents, planAddCoverage, planCancellation, planCorrection, planIssue, planLimitChange, planRefundAllocation, planReinstatement, planRemoveCoverage, planRenewal, refundableCreditCents } from "@/domain/engine";
import { PREMIUM_TYPES } from "@/domain/earned";
import { AlreadyRenewedError, EmailTakenError, NotFoundError, PolicyChangedError } from "@/domain/errors";
import { GL_LIMITS, glLimitOf, type GlLimit, rate, RATING } from "@/domain/rating";
import type { Calc, CancellationBasis, Cents, CoverageCode, IsoDate, Plan, PolicyState } from "@/domain/types";
import { DEMO_PASSWORD } from "@/lib/demo";
import { formatDate, formatRating } from "@/lib/format";
import { db } from "@/server/db/client";
import { aiSuggestions, coverages, customers, documents, emailMessages, ledgerEntries, payments, policies, policyTransactions, refunds, users } from "@/server/db/schema";
import { getStripe, type StripeCustomers, type StripeGateway } from "@/server/integrations/stripe";
import { renderCancellationNotice } from "@/pdf/CancellationNotice";
import { renderDeclarations } from "@/pdf/Declarations";
import { renderEndorsement } from "@/pdf/Endorsement";
import { ensureStripeCustomer } from "./customerService";
import { storeDocument } from "./documentService";
import { sendQueuedEmail, type EmailDeps } from "./emailService";
import { createRefunds, sendRefunds } from "./refundService";
import { isUuid } from "@/lib/utils";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type IssuePolicyInput = {
  customer: {
    legalName: string;
    email: string;
    addressLine1?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    industry?: string | null;
  };
  termStartDate: IsoDate;
  includeCyber: boolean;
  annualRevenueCents: Cents; // the insured's annual revenue: what RATING_V2 rates
  expectedNetCents: Cents; // the premium the broker saw in the preview
};

const sum = (rows: { amountCents: Cents }[]) => rows.reduce((total, r) => total + r.amountCents, 0);

function isUniqueViolation(error: unknown, constraint: string): boolean {
  const e = error as { code?: string; constraint?: string; cause?: unknown };
  return (e?.code === "23505" && e.constraint === constraint) || (e?.cause !== undefined && isUniqueViolation(e.cause, constraint));
}

/** Write a plan's coverage rows and ledger lines for one transaction. Lines post one by one, in plan order. */
async function postPlan(tx: Tx, policyId: string, transactionId: string, plan: Plan) {
  const ids = new Map<string, string>();
  for (const { ref, ...coverage } of plan.newCoverages) {
    const [row] = await tx.insert(coverages).values({ ...coverage, policyId, createdByTransactionId: transactionId }).returning({ id: coverages.id });
    ids.set(ref, row.id);
  }
  if (plan.supersedeCoverageIds.length > 0) {
    await tx.update(coverages).set({ supersededByTransactionId: transactionId }).where(inArray(coverages.id, plan.supersedeCoverageIds));
  }
  for (const { coverageRef, ...entry } of plan.entries) {
    await tx.insert(ledgerEntries).values({ ...entry, policyId, transactionId, coverageId: ids.get(coverageRef) ?? coverageRef });
  }
}

/**
 * T1: the customer, its policyholder login, the policy, its coverages and charges and its declarations PDF,
 * in one DB transaction. The Stripe Customer is created and the declarations emailed after commit.
 */
export async function issuePolicy(input: IssuePolicyInput, actorUserId: string, deps: { stripe?: StripeCustomers } & EmailDeps = {}) {
  const email = input.customer.email.trim().toLowerCase();
  const passwordHash = await hash(DEMO_PASSWORD, 10);

  const { policyId, customerId, emailId } = await db
    .transaction(async (tx) => {
      const plan = planT1(input);
      const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
      if (taken) throw new EmailTakenError();

      const [customer] = await tx.insert(customers).values({ ...input.customer, email }).returning();
      await tx.insert(users).values({ email, passwordHash, role: "policyholder", customerId: customer.id, name: input.customer.legalName });
      const written = await writeT1(tx, customer, plan, { ...input, customer: { ...input.customer, email } }, actorUserId, deps);
      return { ...written, customerId: customer.id };
    })
    .catch((error) => {
      if (isUniqueViolation(error, "users_email_unique")) throw new EmailTakenError(); // lost a race for the email
      throw error;
    });

  await ensureStripeCustomer(customerId, deps.stripe ?? getStripe());
  await sendQueuedEmail(emailId, deps);
  return { policyId };
}

type T1Input = { termStartDate: IsoDate; includeCyber: boolean; annualRevenueCents: Cents; expectedNetCents: Cents };

/** T1 for a customer that already exists (the scenario policy for Acme Robotics); otherwise the same as issuePolicy. */
export async function issuePolicyForCustomer(customerId: string, input: T1Input, actorUserId: string, deps: { stripe?: StripeCustomers } & EmailDeps = {}) {
  const { policyId, emailId } = await db.transaction(async (tx) => {
    const plan = planT1(input);
    const [customer] = isUuid(customerId) ? await tx.select().from(customers).where(eq(customers.id, customerId)) : [];
    if (!customer) throw new NotFoundError("Customer");
    return writeT1(tx, customer, plan, input, actorUserId, deps);
  });
  await ensureStripeCustomer(customerId, deps.stripe ?? getStripe());
  await sendQueuedEmail(emailId, deps);
  return { policyId };
}

/** Validate before taking display-ID numbers: sequences never roll back. */
function planT1(input: T1Input) {
  const plan = planIssue({ termStart: input.termStartDate, includeCyber: input.includeCyber, annualRevenueCents: input.annualRevenueCents });
  if (plan.netCents !== input.expectedNetCents) throw new PolicyChangedError();
  return plan;
}

/** The policy, T1, its charges, and its declarations rendered from this plan, stored with their queued email. */
async function writeT1(
  tx: Tx,
  customer: typeof customers.$inferSelect,
  plan: ReturnType<typeof planIssue>,
  input: { termStartDate: IsoDate; annualRevenueCents: Cents } & Record<string, unknown>, // kept on T1 as what the broker submitted
  actorUserId: string,
  deps: EmailDeps,
  renewal?: { of: { id: string; policyNumber: string }; reason: string },
) {
  const [policy] = await tx
    .insert(policies)
    .values({
      policyNumber: sql`'CVL-' || ${input.termStartDate.slice(0, 4)} || '-' || lpad(nextval('policy_number_seq')::text, 6, '0')`,
      customerId: customer.id,
      termStartDate: input.termStartDate,
      termEndDate: plan.termEnd,
      termDays: plan.termDays,
      annualRevenueCents: input.annualRevenueCents,
      renewalOfPolicyId: renewal?.of.id,
    })
    .returning({ id: policies.id, policyNumber: policies.policyNumber });
  const [t1] = await tx
    .insert(policyTransactions)
    .values({
      displayId: `${policy.policyNumber}-T1`,
      policyId: policy.id,
      seq: 1,
      type: renewal ? "renewal" : "new_business",
      effectiveDate: input.termStartDate,
      reason: renewal?.reason,
      actorUserId,
      input,
    })
    .returning({ id: policyTransactions.id, displayId: policyTransactions.displayId, recordedAt: policyTransactions.recordedAt });
  await postPlan(tx, policy.id, t1.id, plan);

  const pdf = await renderDeclarations({
    head: { policyNumber: policy.policyNumber, transactionDisplayId: t1.displayId, recordedAt: t1.recordedAt, insured: customer },
    renewalOf: renewal?.of.policyNumber,
    termStart: input.termStartDate,
    termEnd: plan.termEnd,
    termDays: plan.termDays,
    revenueCents: input.annualRevenueCents,
    coverages: plan.newCoverages.map((c) => {
      const charge = plan.entries.find((e) => e.coverageRef === c.ref)!;
      const rating = formatRating(rate(c.code, input.annualRevenueCents, glLimitOf(c.limitLabel)));
      return { ...c, name: RATING[c.code].name, chargedCents: charge.amountCents, coveredDays: charge.calc.coveredDays, rating };
    }),
    totalCents: plan.netCents,
  });
  const { emailId } = await storeDocument(
    tx,
    { policyId: policy.id, transactionId: t1.id, kind: "declarations", fileName: `${policy.policyNumber}-declarations.pdf`, pdf },
    deps.email === false
      ? null
      : { toEmail: customer.email, subject: renewal ? `Your policy was renewed as ${policy.policyNumber} [${t1.displayId}]` : `Your policy ${policy.policyNumber} is active [${t1.displayId}]` },
  );
  return { policyId: policy.id, policyNumber: policy.policyNumber, emailId };
}


/** Everything the engine needs about a policy. For a write, call it inside the transaction after the lock. */
export async function loadState(q: typeof db | Tx, policyId: string) {
  const [row] = isUuid(policyId)
    ? await q.select({ policy: policies, customer: customers }).from(policies).innerJoin(customers, eq(customers.id, policies.customerId)).where(eq(policies.id, policyId))
    : [];
  if (!row) throw new NotFoundError();
  const { policy, customer } = row;
  // One after another: inside a transaction `q` is a single connection, and pg refuses overlapping queries on it (pg 9).
  const coverageRows = await q.select().from(coverages).where(and(eq(coverages.policyId, policyId), isNull(coverages.supersededByTransactionId)));
  const lines = await q.select().from(ledgerEntries).where(eq(ledgerEntries.policyId, policyId)).orderBy(asc(ledgerEntries.seq));
  const paymentRows = await q
    .select({ id: payments.id, displayId: payments.displayId, amountCents: payments.amountCents, status: payments.status, refundable: payments.refundable }) // refundable: refund allocation skips a disputed charge Stripe will not refund
    .from(payments)
    .where(eq(payments.policyId, policyId));
  const refundRows = await q
    .select({ id: refunds.id, paymentId: refunds.paymentId, amountCents: refunds.amountCents, status: refunds.status })
    .from(refunds)
    .where(eq(refunds.policyId, policyId));
  const { legalName, email, addressLine1, city, state, postalCode } = customer;
  return {
    policyNumber: policy.policyNumber,
    customerId: policy.customerId,
    cancelEffectiveDate: policy.cancelEffectiveDate,
    customer: { legalName, email, addressLine1, city, state, postalCode }, // the insured, for documents and their emails
    policy: { id: policy.id, status: policy.status, termStart: policy.termStartDate, termEnd: policy.termEndDate, termDays: policy.termDays, annualRevenueCents: policy.annualRevenueCents },
    coverages: coverageRows.map(({ id, code, limitLabel, annualPremiumCents, ratingVersion, effectiveDate, endDate }) => ({
      id,
      code,
      limitLabel,
      annualPremiumCents,
      ratingVersion,
      effectiveDate,
      endDate,
    })),
    entries: lines.map((l) => ({ ...l, calc: l.calc as Calc | null })),
    payments: paymentRows,
    refunds: refundRows,
  };
}
type LoadedState = Awaited<ReturnType<typeof loadState>>;

/** Lock the policy row, then read its state: every write that posts ledger lines starts here. */
export async function lockAndLoad(tx: Tx, policyId: string) {
  if (isUuid(policyId)) await tx.select({ id: policies.id }).from(policies).where(eq(policies.id, policyId)).for("update");
  return loadState(tx, policyId);
}

/** The next transaction (T2, T3, …) of a locked policy. */
async function insertTransaction(
  tx: Tx,
  state: { policy: { id: string }; policyNumber: string },
  values: Pick<typeof policyTransactions.$inferInsert, "type" | "effectiveDate" | "reason" | "actorUserId" | "input" | "correctsTransactionId">,
) {
  const [{ seq }] = await tx
    .select({ seq: sql<number>`coalesce(max(${policyTransactions.seq}), 0) + 1` })
    .from(policyTransactions)
    .where(eq(policyTransactions.policyId, state.policy.id));
  const [t] = await tx
    .insert(policyTransactions)
    .values({ ...values, policyId: state.policy.id, seq, displayId: `${state.policyNumber}-T${seq}` })
    .returning({ id: policyTransactions.id, displayId: policyTransactions.displayId, recordedAt: policyTransactions.recordedAt });
  return t;
}

const FILE_SUFFIX = { declarations: "declarations", endorsement: "endorsement", cancellation_notice: "cancellation-notice" } as const;

/** Store the PDF a transaction rendered from its own state and plan, and queue its email (subject ends with the transaction ID). */
function fileDocument(tx: Tx, state: LoadedState, t: { id: string; displayId: string }, kind: keyof typeof FILE_SUFFIX, subject: string, pdf: Buffer, deps: EmailDeps) {
  return storeDocument(
    tx,
    { policyId: state.policy.id, transactionId: t.id, kind, fileName: `${t.displayId}-${FILE_SUFFIX[kind]}.pdf`, pdf },
    deps.email === false ? null : { toEmail: state.customer.email, subject: `${subject} [${t.displayId}]` },
  );
}

const head = (state: LoadedState, t: { displayId: string; recordedAt: Date }) => ({
  policyNumber: state.policyNumber,
  transactionDisplayId: t.displayId,
  recordedAt: t.recordedAt,
  insured: state.customer,
});

/** What the money dialog shows before Confirm: each line with its formula, the net change, the balance before and after. */
function preview(state: PolicyState, plan: Plan) {
  const balanceCents = sum(state.entries);
  return { lines: plan.entries, netCents: plan.netCents, balanceCents, newBalanceCents: balanceCents + plan.netCents };
}
/** Cancellation also shows the refund Confirm will start, slice by slice. */
export type MoneyPreview = ReturnType<typeof preview> & { refundCents?: Cents; refunds?: { paymentDisplayId: string; amountCents: Cents }[] };

/** One endorsement: what it is, how to plan it under the lock, and the sentence its PDF says. */
type Endorsement = {
  type: "add_coverage" | "correct_effective_date" | "change_limit" | "remove_coverage" | "reinstatement";
  effectiveDate: IsoDate | ((state: LoadedState) => IsoDate);
  subject?: string;
  apply?: (tx: Tx) => Promise<unknown>; // a change to the policy row itself, in the same transaction
  plan: (state: LoadedState, tx: Tx) => { plan: Plan; correctsTransactionId?: string } | Promise<{ plan: Plan; correctsTransactionId?: string }>;
  change: (state: LoadedState, plan: Plan) => string;
};

/**
 * Every endorsement the same way: lock the policy, plan, refuse a net that differs from what the broker previewed,
 * record the transaction, post its lines, render and file the endorsement PDF; the email goes after commit.
 */
async function endorse(policyId: string, request: { reason: string; expectedNetCents: Cents }, actorUserId: string, deps: EmailDeps, e: Endorsement) {
  const { transactionDisplayId, emailId } = await db.transaction(async (tx) => {
    const state = await lockAndLoad(tx, policyId);
    const { plan, correctsTransactionId } = await e.plan(state, tx);
    if (plan.netCents !== request.expectedNetCents) throw new PolicyChangedError();
    const effectiveDate = typeof e.effectiveDate === "function" ? e.effectiveDate(state) : e.effectiveDate;
    const t = await insertTransaction(tx, state, { type: e.type, effectiveDate, reason: request.reason, actorUserId, input: request, correctsTransactionId });
    await postPlan(tx, policyId, t.id, plan);
    await e.apply?.(tx);
    const pdf = await renderEndorsement({ head: head(state, t), change: e.change(state, plan), effectiveDate, reason: request.reason, lines: plan.entries, netCents: plan.netCents });
    const { emailId } = await fileDocument(tx, state, t, "endorsement", e.subject ?? "Your policy was updated", pdf, deps);
    return { transactionDisplayId: t.displayId, emailId };
  });
  await sendQueuedEmail(emailId, deps);
  return { transactionDisplayId };
}

export type AddCoverageInput = { code: CoverageCode; effectiveDate: IsoDate };

/** Preview T2: the same plan Confirm will post, nothing written. */
export async function previewAddCoverage(policyId: string, input: AddCoverageInput) {
  const state = await loadState(db, policyId);
  return preview(state, planAddCoverage(state, input));
}

/** T2: re-plan under the policy lock; refuse if the net is not what the broker previewed. The endorsement is emailed after commit. */
export async function addCoverage(policyId: string, input: AddCoverageInput & { reason: string; expectedNetCents: Cents }, actorUserId: string, deps: EmailDeps = {}) {
  return endorse(policyId, input, actorUserId, deps, {
    type: "add_coverage",
    effectiveDate: input.effectiveDate,
    plan: (state) => ({ plan: planAddCoverage(state, input) }),
    change: (_, plan) => {
      const added = plan.newCoverages[0];
      return `${RATING[added.code].name} added from ${formatDate(added.effectiveDate)} to ${formatDate(added.endDate)}, limit ${added.limitLabel}.`;
    },
  });
}

export type CorrectionInput = { coverageId: string; newEffectiveDate: IsoDate };

/** Preview T3: the old charge reversed, the re-rated charge, the net; nothing written. */
/**
 * The coverage a correction names was already replaced by another correction: the broker's dialog was
 * opened before it. That is a changed policy (preview again), not a wrong coverage.
 */
async function refuseReplaced(q: typeof db | Tx, policyId: string, coverageId: string) {
  if (!isUuid(coverageId)) return; // the engine refuses it as not live
  const [c] = await q
    .select({ replacedBy: coverages.supersededByTransactionId })
    .from(coverages)
    .where(and(eq(coverages.id, coverageId), eq(coverages.policyId, policyId)));
  if (c?.replacedBy) throw new PolicyChangedError();
}

export async function previewCorrection(policyId: string, input: CorrectionInput) {
  const state = await loadState(db, policyId);
  await refuseReplaced(db, policyId, input.coverageId);
  return preview(state, planCorrection(state, input));
}

/**
 * T3: correct the Cyber add-on's effective date under the policy lock. The transaction records which
 * one it corrects (the one that created the coverage being replaced). A credit stays on the policy.
 */
export async function correctEffectiveDate(policyId: string, input: CorrectionInput & { reason: string; expectedNetCents: Cents }, actorUserId: string, deps: EmailDeps = {}) {
  return endorse(policyId, input, actorUserId, deps, {
    type: "correct_effective_date",
    effectiveDate: input.newEffectiveDate,
    subject: "A correction to your policy",
    plan: async (state, tx) => {
      await refuseReplaced(tx, policyId, input.coverageId); // read under the lock: a correction that just committed is seen
      const plan = planCorrection(state, input); // refuses anything but a live Cyber coverage of this policy
      const [corrected] = await tx.select({ id: coverages.createdByTransactionId }).from(coverages).where(eq(coverages.id, input.coverageId));
      return { plan, correctsTransactionId: corrected.id };
    },
    change: (state) => {
      const old = state.coverages.find((c) => c.id === input.coverageId)!;
      return `${RATING[old.code].name}'s effective date is corrected from ${formatDate(old.effectiveDate)} to ${formatDate(input.newEffectiveDate)}. Its charge is reversed and re-rated from the new date.`;
    },
  });
}

export type LimitChangeInput = { limit: GlLimit; effectiveDate: IsoDate };

/** Preview: the stretch the date falls in reversed and re-billed at the old and new limits; nothing written. */
export async function previewLimitChange(policyId: string, input: LimitChangeInput) {
  const state = await loadState(db, policyId);
  return preview(state, planLimitChange(state, input));
}

/** General Liability's limits from a date, under the policy lock; refuses if the net is not what the broker previewed. */
export async function changeLimit(policyId: string, input: LimitChangeInput & { reason: string; expectedNetCents: Cents }, actorUserId: string, deps: EmailDeps = {}) {
  return endorse(policyId, input, actorUserId, deps, {
    type: "change_limit",
    effectiveDate: input.effectiveDate,
    plan: (state) => ({ plan: planLimitChange(state, input) }),
    change: (_, plan) => {
      const changed = plan.newCoverages.at(-1)!;
      return `General Liability's limits change to ${GL_LIMITS[input.limit].limitLabel} from ${formatDate(changed.effectiveDate)} to ${formatDate(changed.endDate)}. That stretch's charge is reversed and re-billed: the old limit up to the change, the new one from it.`;
    },
  });
}

export type RemoveCoverageInput = { code: CoverageCode; effectiveDate: IsoDate };

/** Preview: the add-on's charge reversed and re-billed for the days it was in force; nothing written. */
export async function previewRemoveCoverage(policyId: string, input: RemoveCoverageInput) {
  const state = await loadState(db, policyId);
  return preview(state, planRemoveCoverage(state, input));
}

/** Take the Cyber add-on off from a date, under the policy lock; refuses if the net is not what the broker previewed. A credit waits for Refund credit. */
export async function removeCoverage(policyId: string, input: RemoveCoverageInput & { reason: string; expectedNetCents: Cents }, actorUserId: string, deps: EmailDeps = {}) {
  return endorse(policyId, input, actorUserId, deps, {
    type: "remove_coverage",
    effectiveDate: input.effectiveDate,
    plan: (state) => ({ plan: planRemoveCoverage(state, input) }),
    change: (_, plan) => {
      const { name } = RATING[input.code];
      const kept = plan.newCoverages[0];
      return kept
        ? `${name} is removed from ${formatDate(input.effectiveDate)}. Its charge is reversed and re-billed for the days it was in force, ${formatDate(kept.effectiveDate)} to ${formatDate(kept.endDate)}.`
        : `${name} is removed before it starts. Its whole charge is taken back.`;
    },
  });
}

/** Preview: the cancellation undone, line by line; nothing written. */
export async function previewReinstatement(policyId: string) {
  const state = await loadState(db, policyId);
  return preview(state, planReinstatement(state));
}

/**
 * Reinstate a cancelled policy under its lock, effective on the cancel date: the coverages the cancellation cut come
 * back for their original dates, the policy is active again, and what was refunded is due again.
 */
export async function reinstatePolicy(policyId: string, input: { reason: string; expectedNetCents: Cents }, actorUserId: string, deps: EmailDeps = {}) {
  return endorse(policyId, input, actorUserId, deps, {
    type: "reinstatement",
    effectiveDate: (state) => state.cancelEffectiveDate!,
    subject: "Your policy was reinstated",
    plan: (state) => ({ plan: planReinstatement(state) }),
    apply: (tx) => tx.update(policies).set({ status: "active", cancelEffectiveDate: null }).where(eq(policies.id, policyId)),
    change: (state, plan) => {
      const back = plan.newCoverages.map((c) => `${RATING[c.code].name} ${formatDate(c.effectiveDate)} to ${formatDate(c.endDate)}`).join(", ");
      return `The cancellation effective ${formatDate(state.cancelEffectiveDate!)} is undone and the policy is active again: ${back}. The premium it returned is charged again.`;
    },
  });
}

/** A policy is renewed once: the unique link refuses a second one too, this says which policy it became. */
async function refuseRenewed(q: typeof db | Tx, policyId: string, policyNumber: string) {
  const [renewed] = await q.select({ policyNumber: policies.policyNumber }).from(policies).where(eq(policies.renewalOfPolicyId, policyId));
  if (renewed) throw new AlreadyRenewedError(`${policyNumber} was already renewed as ${renewed.policyNumber}.`);
}

/** Preview: the renewal's charges for the whole next term. It is a new policy, so its balance starts at zero. Nothing written. */
export async function previewRenewal(policyId: string): Promise<MoneyPreview> {
  const state = await loadState(db, policyId);
  const plan = planRenewal(state);
  await refuseRenewed(db, policyId, state.policyNumber);
  return { lines: plan.entries, netCents: plan.netCents, balanceCents: 0, newBalanceCents: plan.netCents };
}

/**
 * Renewal: the next term as a new policy for the same customer, linked to this one, under this policy's lock. Refuses a
 * net that differs from the preview before any policy number is taken. Its declarations are emailed after commit.
 */
export async function renewPolicy(policyId: string, input: { reason: string; expectedNetCents: Cents }, actorUserId: string, deps: EmailDeps = {}) {
  const renewed = await db.transaction(async (tx) => {
    const state = await lockAndLoad(tx, policyId);
    const plan = planRenewal(state);
    await refuseRenewed(tx, policyId, state.policyNumber);
    if (plan.netCents !== input.expectedNetCents) throw new PolicyChangedError();
    const [customer] = await tx.select().from(customers).where(eq(customers.id, state.customerId));
    const of = { id: policyId, policyNumber: state.policyNumber };
    return writeT1(tx, customer, plan, { termStartDate: plan.termStart, annualRevenueCents: state.policy.annualRevenueCents, ...input }, actorUserId, deps, { of, reason: input.reason });
  });
  await sendQueuedEmail(renewed.emailId, deps);
  return { policyId: renewed.policyId, policyNumber: renewed.policyNumber };
}

const COVERAGE_ORDER = { GL: 0, CYBER: 1 } as const;
/** The lines a transaction posts itself, inside its own DB transaction (a cancellation's refund lines come later, from Stripe). */

/** Everything the broker's policy workspace shows, or null when there is no such policy. */
export type CancellationInput = { cancelDate: IsoDate; basis?: CancellationBasis }; // basis: who asked, pro-rata by default

/** Preview T4: the return premiums, and the refund of the credit they leave, nothing written. */
export async function previewCancellation(policyId: string, input: CancellationInput): Promise<MoneyPreview> {
  const state = await loadState(db, policyId);
  const plan = planCancellation(state, input);
  const displayId = new Map(state.payments.map((p) => [p.id, p.displayId]));
  const refunds = plan.refundCents > 0 ? planRefundAllocation(state, plan.refundCents) : [];
  return {
    ...preview(state, plan),
    refundCents: plan.refundCents,
    refunds: refunds.map((r) => ({ paymentDisplayId: displayId.get(r.paymentId)!, amountCents: r.amountCents })),
  };
}

/**
 * T4 under the policy lock: the return premiums post, the policy is cancelled at once (whatever the cancel
 * date), its live coverages end on the cancel date, and the credit left becomes refund rows. Confirm must
 * match both the net and the refund the broker previewed. The Stripe refunds go out after commit.
 */
export async function cancelPolicy(
  policyId: string,
  input: CancellationInput & { reason: string; expectedNetCents: Cents; expectedRefundCents: Cents },
  actorUserId: string,
  deps: { stripe: StripeGateway } & EmailDeps,
) {
  const { transactionDisplayId, rows, emailId } = await db.transaction(async (tx) => {
    const state = await lockAndLoad(tx, policyId);
    const plan = planCancellation(state, input);
    if (plan.netCents !== input.expectedNetCents || plan.refundCents !== input.expectedRefundCents) throw new PolicyChangedError();
    const t = await insertTransaction(tx, state, { type: "cancellation", effectiveDate: input.cancelDate, reason: input.reason, actorUserId, input });
    await postPlan(tx, policyId, t.id, plan);
    await tx.update(policies).set({ status: "cancelled", cancelEffectiveDate: input.cancelDate }).where(eq(policies.id, policyId));
    await tx
      .update(coverages)
      // Ends on the cancel date: never before its start (one not started yet gets zero days), never after its own end
      // (a stretch a limit change closed, or a removed Cyber, already ended).
      .set({ endDate: sql`least(${coverages.endDate}, greatest(${coverages.effectiveDate}, ${input.cancelDate}::date))` })
      .where(and(eq(coverages.policyId, policyId), isNull(coverages.supersededByTransactionId)));
    const rows = await createRefunds(tx, state, plan.refundCents, { actorUserId, transactionId: t.id });
    const paymentDisplayId = new Map(state.payments.map((p) => [p.id, p.displayId]));
    const pdf = await renderCancellationNotice({
      head: head(state, t),
      cancelDate: input.cancelDate,
      basis: input.basis,
      reason: input.reason,
      lines: plan.entries,
      netCents: plan.netCents,
      refunds: rows.map((r) => ({ paymentDisplayId: paymentDisplayId.get(r.paymentId)!, amountCents: r.amountCents })),
      balanceAfterCents: sum(state.entries) + plan.netCents,
    });
    const { emailId } = await fileDocument(tx, state, t, "cancellation_notice", "Your policy was cancelled", pdf, deps);
    return { transactionDisplayId: t.displayId, rows, emailId };
  });
  const sent = await sendRefunds(rows, deps);
  await sendQueuedEmail(emailId, deps);
  return { transactionDisplayId, ...sent };
}

export async function getPolicyWorkspace(policyId: string) {
  if (!isUuid(policyId)) return null;
  const [row] = await db
    .select({ policy: policies, customer: customers })
    .from(policies)
    .innerJoin(customers, eq(customers.id, policies.customerId))
    .where(eq(policies.id, policyId));
  if (!row) return null;

  const [transactions, coverageRows, lines, paymentRows, refundRows, documentRows, aiLinked, [renewalOf], [renewedAs]] = await Promise.all([
    db
      .select({ transaction: policyTransactions, actorName: users.name })
      .from(policyTransactions)
      .leftJoin(users, eq(users.id, policyTransactions.actorUserId))
      .where(eq(policyTransactions.policyId, policyId))
      .orderBy(asc(policyTransactions.seq)),
    db.select().from(coverages).where(eq(coverages.policyId, policyId)),
    db.select().from(ledgerEntries).where(eq(ledgerEntries.policyId, policyId)).orderBy(asc(ledgerEntries.seq)),
    db.select().from(payments).where(eq(payments.policyId, policyId)).orderBy(asc(payments.createdAt), asc(payments.displayId)),
    db
      .select({ refund: refunds, paymentDisplayId: payments.displayId })
      .from(refunds)
      .innerJoin(payments, eq(payments.id, refunds.paymentId))
      .where(eq(refunds.policyId, policyId))
      .orderBy(asc(refunds.createdAt), asc(refunds.displayId)),
    db
      .select({ id: documents.id, displayId: documents.displayId, kind: documents.kind, fileName: documents.fileName, transactionId: documents.transactionId, createdAt: documents.createdAt, email: emailMessages })
      .from(documents)
      .leftJoin(emailMessages, eq(emailMessages.documentId, documents.id))
      .where(eq(documents.policyId, policyId))
      .orderBy(asc(documents.createdAt), asc(documents.displayId)),
    db.select({ transactionId: aiSuggestions.transactionId }).from(aiSuggestions).where(eq(aiSuggestions.policyId, policyId)),
    // the policy this one renews, and the one that renews it
    row.policy.renewalOfPolicyId
      ? db.select({ id: policies.id, policyNumber: policies.policyNumber }).from(policies).where(eq(policies.id, row.policy.renewalOfPolicyId))
      : Promise.resolve([]),
    db.select({ id: policies.id, policyNumber: policies.policyNumber }).from(policies).where(eq(policies.renewalOfPolicyId, policyId)),
  ]);
  const aiConfirmed = new Set(aiLinked.map((s) => s.transactionId).filter(Boolean));
  const txn = new Map(transactions.map(({ transaction }) => [transaction.id, transaction]));
  const { policy, customer } = row;

  return {
    policy: {
      id: policy.id,
      policyNumber: policy.policyNumber,
      status: policy.status,
      termStart: policy.termStartDate,
      termEnd: policy.termEndDate,
      termDays: policy.termDays,
      annualRevenueCents: policy.annualRevenueCents,
      cancelEffectiveDate: policy.cancelEffectiveDate,
      renewalOf: renewalOf ?? null,
      renewedAs: renewedAs ?? null,
    },
    customer: {
      id: customer.id,
      displayId: customer.displayId,
      legalName: customer.legalName,
      email: customer.email,
      stripeCustomerId: customer.stripeCustomerId,
      addressLine1: customer.addressLine1, // the insured block of a statement PDF
      city: customer.city,
      state: customer.state,
      postalCode: customer.postalCode,
    },
    balanceCents: sum(lines),
    payableNowCents: payableNowCents({ entries: lines, payments: paymentRows }),
    payments: paymentRows,
    refundableCreditCents: refundableCreditCents({ entries: lines, refunds: refundRows.map((r) => r.refund) }),
    // canRetry: Stripe never answered the create call, so "Retry refund" may resend it with the same key.
    refunds: refundRows.map(({ refund, paymentDisplayId }) => ({ ...refund, paymentDisplayId, canRetry: refund.status === "pending" && !refund.stripeRefundId })),
    premiumCents: sum(lines.filter((l) => PREMIUM_TYPES.has(l.type))),
    coverages: coverageRows
      .map((c) => ({
        ...c,
        name: RATING[c.code].name,
        createdBy: txn.get(c.createdByTransactionId)!.displayId,
        createdSeq: txn.get(c.createdByTransactionId)!.seq,
        supersededBy: c.supersededByTransactionId ? txn.get(c.supersededByTransactionId)!.displayId : null,
      }))
      // By coverage, replaced rows first (history), then by date: General Liability's stretches after limit changes read in order.
      .sort(
        (a, b) =>
          COVERAGE_ORDER[a.code] - COVERAGE_ORDER[b.code] ||
          Number(!a.supersededBy) - Number(!b.supersededBy) ||
          a.effectiveDate.localeCompare(b.effectiveDate) ||
          a.createdSeq - b.createdSeq,
      ),
    timeline: transactions.map(({ transaction: t, actorName }) => ({
      id: t.id,
      displayId: t.displayId,
      seq: t.seq,
      type: t.type,
      effectiveDate: t.effectiveDate,
      recordedAt: t.recordedAt,
      reason: t.reason,
      correctsDisplayId: t.correctsTransactionId ? txn.get(t.correctsTransactionId)!.displayId : null,
      actorName,
      aiSuggested: aiConfirmed.has(t.id), // "AI suggested, broker confirmed"
      document: documentRows.filter((d) => d.transactionId === t.id).map(({ id, displayId, kind }) => ({ id, displayId, kind }))[0] ?? null, // its PDF, one per transaction
      netCents: sum(lines.filter((l) => l.transactionId === t.id && PREMIUM_TYPES.has(l.type))), // what the broker previewed; a cancellation's refund line links to it too
    })),
    documents: documentRows.map((d) => ({ ...d, transactionDisplayId: txn.get(d.transactionId)!.displayId })),
    statement: buildStatement(
      lines.map((l) => ({
        ...l,
        calc: l.calc as Calc | null,
        transactionDisplayId: l.transactionId ? txn.get(l.transactionId)!.displayId : null,
      })),
    ),
  };
}

export type PolicyWorkspace = NonNullable<Awaited<ReturnType<typeof getPolicyWorkspace>>>;

/** A customer's policies, for the policyholder's home page. */
export function listCustomerPolicies(customerId: string) {
  return db.select().from(policies).where(eq(policies.customerId, customerId)).orderBy(asc(policies.createdAt));
}

// Last activity: the newest ledger line or payment change (a started or failed payment posts no line).
const lastActivity = sql`greatest(max(${ledgerEntries.postedAt}), (select max(${payments.updatedAt}) from ${payments} where ${payments.policyId} = ${policies.id}))`;

/** The broker home: every policy with its balance and premium, and the KPI strip over the whole book (search narrows the rows only). */
// ponytail: loads every policy and searches in memory; move the search and KPI sums into SQL past a few thousand policies.
export async function listPolicies(search = "") {
  const all = await db
    .select({
      id: policies.id,
      policyNumber: policies.policyNumber,
      customerName: customers.legalName,
      status: policies.status,
      termStart: policies.termStartDate,
      termEnd: policies.termEndDate,
      cancelEffectiveDate: policies.cancelEffectiveDate,
      // distinct: after a limit change General Liability has two live stretches
      coverageCodes: sql<CoverageCode[]>`array(select live.code::text from (select distinct ${coverages.code} as code from ${coverages} where ${coverages.policyId} = ${policies.id} and ${coverages.supersededByTransactionId} is null) live order by live.code)`,
      balanceCents: sql<number>`coalesce(sum(${ledgerEntries.amountCents}), 0)::bigint`.mapWith(Number),
      premiumCents: sql<number>`coalesce(sum(${ledgerEntries.amountCents}) filter (where ${inArray(ledgerEntries.type, [...PREMIUM_TYPES])}), 0)::bigint`.mapWith(Number),
      lastActivityAt: lastActivity.mapWith(policies.createdAt),
    })
    .from(policies)
    .innerJoin(customers, eq(customers.id, policies.customerId))
    .leftJoin(ledgerEntries, eq(ledgerEntries.policyId, policies.id))
    .groupBy(policies.id, customers.id)
    .orderBy(desc(lastActivity), desc(policies.policyNumber));

  const kpis = { activePolicies: 0, premiumCents: 0, totalDueCents: 0, totalCreditCents: 0 };
  for (const p of all) {
    if (p.status === "active") kpis.activePolicies++;
    kpis.premiumCents += p.premiumCents;
    if (p.balanceCents > 0) kpis.totalDueCents += p.balanceCents;
    if (p.balanceCents < 0) kpis.totalCreditCents -= p.balanceCents;
  }
  const q = search.trim().toLowerCase();
  const rows = q ? all.filter((p) => p.policyNumber.toLowerCase().includes(q) || p.customerName.toLowerCase().includes(q)) : all;
  return { rows, kpis };
}
