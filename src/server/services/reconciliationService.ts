import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { NotFoundError } from "@/domain/errors";
import type { Cents } from "@/domain/types";
import { formatMoney } from "@/lib/format";
import { db } from "@/server/db/client";
import { ledgerEntries, payments, policies, refunds } from "@/server/db/schema";
import type { StripeCheckoutSession, StripeGateway, StripePaymentIntent, StripeRefund } from "@/server/integrations/stripe";
import { logOutbound } from "./eventService";
import { applyCheckoutSession, applyPaymentIntent, FORWARD as PAYMENT_FORWARD, statusOf } from "./paymentService";
import { applyRefund, FORWARD as REFUND_FORWARD, STATUS as REFUND_STATUS } from "./refundService";

export type ReconciliationRow = {
  kind: "payment" | "refund";
  id: string;
  displayId: string;
  policyId: string;
  policyNumber: string;
  stripeId: string | null;
  coverline: { status: string; amountCents: Cents; ledgerCents: Cents };
  stripe: { status: string | null; amountCents: Cents | null }; // in Coverline's words; null = Stripe has nothing or did not answer
  expectedLedgerCents: Cents; // what the ledger should hold for this row, given what Stripe says
  issues: string[]; // empty: it ties out
  repairable: boolean; // Stripe moved forward and our row lags: a missed webhook, applied the webhook's way
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What Stripe holds for one payment: through its Checkout Session when the PaymentIntent never reached us. */
async function stripePayment(p: typeof payments.$inferSelect, stripe: StripeGateway) {
  const session = !p.stripePaymentIntentId && p.stripeCheckoutSessionId ? await stripe.checkout.sessions.retrieve(p.stripeCheckoutSessionId) : null;
  const intentId = p.stripePaymentIntentId ?? (typeof session?.payment_intent === "string" ? session.payment_intent : (session?.payment_intent?.id ?? null));
  const intent = intentId ? await stripe.paymentIntents.retrieve(intentId) : null;
  return { session, intent };
}

function compare(row: Omit<ReconciliationRow, "issues" | "repairable" | "expectedLedgerCents">, expectedLedgerCents: Cents, canMove: boolean): ReconciliationRow {
  const { coverline, stripe } = row;
  const issues = [
    stripe.status !== coverline.status && `Stripe says ${stripe.status}; Coverline says ${coverline.status}.`,
    stripe.amountCents !== null && stripe.amountCents !== coverline.amountCents && `Stripe has ${formatMoney(stripe.amountCents)}; Coverline has ${formatMoney(coverline.amountCents)}.`,
    coverline.ledgerCents !== expectedLedgerCents && `The ledger holds ${formatMoney(coverline.ledgerCents)}; Stripe's state means ${formatMoney(expectedLedgerCents)}.`,
  ].filter((issue): issue is string => Boolean(issue));
  const amountsAgree = stripe.amountCents === null || stripe.amountCents === coverline.amountCents;
  return { ...row, expectedLedgerCents, issues, repairable: canMove && amountsAgree };
}

/**
 * Every payment and refund Coverline knows, checked against Stripe: status, amount, and the ledger lines
 * that status should have posted. Read-only; one outbound row in the integration log per run.
 * Scope: Coverline's rows. A Stripe object with no row here (another environment shares the sandbox) is not listed.
 */
// ponytail: one Stripe read per row, in parallel; page through in batches if the book outgrows Stripe's read rate limit.
export async function reconcileWithStripe(deps: { stripe: StripeGateway }) {
  const [paymentRows, refundRows, lines] = await Promise.all([
    db.select({ payment: payments, policyNumber: policies.policyNumber }).from(payments).innerJoin(policies, eq(policies.id, payments.policyId)).orderBy(asc(payments.displayId)),
    db.select({ refund: refunds, policyNumber: policies.policyNumber }).from(refunds).innerJoin(policies, eq(policies.id, refunds.policyId)).orderBy(asc(refunds.displayId)),
    db
      .select({ type: ledgerEntries.type, amountCents: ledgerEntries.amountCents, paymentId: ledgerEntries.paymentId, refundId: ledgerEntries.refundId })
      .from(ledgerEntries)
      .where(inArray(ledgerEntries.type, ["payment", "refund", "refund_reversal"])),
  ]);
  const ledgerFor = (key: "paymentId" | "refundId", id: string) => lines.filter((l) => l[key] === id).reduce((sum, l) => sum + l.amountCents, 0);
  let collected = 0;
  let refunded = 0;

  const paymentChecks = paymentRows.map(async ({ payment: p, policyNumber }): Promise<ReconciliationRow> => {
    const base = { kind: "payment" as const, id: p.id, displayId: p.displayId, policyId: p.policyId, policyNumber };
    const coverline = { status: p.status, amountCents: p.amountCents, ledgerCents: ledgerFor("paymentId", p.id) };
    try {
      const { session, intent } = await stripePayment(p, deps.stripe);
      const status = intent ? (statusOf(intent) ?? "open") : session?.status === "expired" ? "canceled" : "open"; // no PaymentIntent: nothing paid
      if (intent && status === "succeeded") collected += intent.amount_received;
      const stripe = { status, amountCents: intent?.amount ?? null };
      const expected = status === "succeeded" ? -(intent?.amount ?? 0) : 0;
      return compare({ ...base, stripeId: intent?.id ?? session?.id ?? null, coverline, stripe }, expected, PAYMENT_FORWARD[p.status].includes(status));
    } catch (error) {
      return { ...base, stripeId: p.stripePaymentIntentId, coverline, stripe: { status: null, amountCents: null }, expectedLedgerCents: coverline.ledgerCents, issues: [`Stripe did not answer: ${message(error)}`], repairable: false };
    }
  });

  const refundChecks = refundRows.map(async ({ refund: r, policyNumber }): Promise<ReconciliationRow> => {
    const base = { kind: "refund" as const, id: r.id, displayId: r.displayId, policyId: r.policyId, policyNumber, stripeId: r.stripeRefundId };
    const coverline = { status: r.status, amountCents: r.amountCents, ledgerCents: ledgerFor("refundId", r.id) };
    if (!r.stripeRefundId) {
      // Stripe never created it: refused (failed, nothing posted) or never answered (pending: Retry refund resends it).
      const stripe = { status: r.status === "pending" ? "not sent" : r.status, amountCents: null };
      return compare({ ...base, coverline, stripe }, 0, false);
    }
    try {
      const answer: StripeRefund = await deps.stripe.refunds.retrieve(r.stripeRefundId);
      const status = REFUND_STATUS[answer.status ?? ""] ?? answer.status ?? "unknown";
      if (status === "succeeded") refunded += answer.amount;
      const stripe = { status, amountCents: answer.amount };
      return compare({ ...base, coverline, stripe }, status === "succeeded" ? answer.amount : 0, REFUND_FORWARD[r.status].includes(status as never));
    } catch (error) {
      return { ...base, coverline, stripe: { status: null, amountCents: null }, expectedLedgerCents: coverline.ledgerCents, issues: [`Stripe did not answer: ${message(error)}`], repairable: false };
    }
  });

  const rows = await Promise.all([...paymentChecks, ...refundChecks]);
  const sumOf = (types: string[]) => lines.filter((l) => types.includes(l.type)).reduce((sum, l) => sum + l.amountCents, 0);
  const report = {
    rows,
    mismatched: rows.filter((r) => r.issues.length > 0).length,
    totals: { stripeCollectedCents: collected, ledgerPaymentsCents: 0 - sumOf(["payment"]) /* never -0 */, stripeRefundedCents: refunded, ledgerRefundsCents: sumOf(["refund", "refund_reversal"]) },
  };
  const unanswered = rows.filter((r) => r.issues.some((i) => i.startsWith("Stripe did not answer")));
  await logOutbound({
    provider: "stripe",
    type: "GET reconciliation",
    externalId: `reconciliation:${new Date().toISOString()}`,
    payload: { checked: rows.length, mismatched: report.mismatched, totals: report.totals, objects: rows.map((r) => r.stripeId).filter(Boolean) },
    error: unanswered.length > 0 ? `Stripe did not answer for ${unanswered.map((r) => r.displayId).join(", ")}` : undefined,
  });
  return report;
}

/**
 * Apply Stripe's current state to one row, exactly as its missed webhook would have: retrieve fresh, outside
 * the transaction, then the same apply functions (policy lock, compare-and-set, ledger line). Idempotent.
 */
export async function repairFromStripe(kind: "payment" | "refund", id: string, deps: { stripe: StripeGateway }) {
  if (!z.uuid().safeParse(id).success) throw new NotFoundError(kind === "payment" ? "Payment" : "Refund");
  if (kind === "payment") {
    const [p] = await db.select().from(payments).where(eq(payments.id, id));
    if (!p) throw new NotFoundError("Payment");
    const { session, intent } = await stripePayment(p, deps.stripe);
    const outcome = await db.transaction(async (tx) => {
      const recorded = session ? (await applyCheckoutSession(tx, session as StripeCheckoutSession)).outcome : null;
      return intent ? (await applyPaymentIntent(tx, intent as StripePaymentIntent)).outcome : recorded;
    });
    await logOutbound({ provider: "stripe", type: "GET repair payment", externalId: `repair:${p.displayId}:${new Date().toISOString()}`, payload: { stripeId: intent?.id ?? session?.id, outcome }, paymentId: p.id });
    return { displayId: p.displayId, outcome: outcome ?? "already_applied" };
  }
  const [r] = await db.select().from(refunds).where(eq(refunds.id, id));
  if (!r) throw new NotFoundError("Refund");
  if (!r.stripeRefundId) return { displayId: r.displayId, outcome: "ignored_unknown" as const }; // nothing at Stripe: Retry refund resends it
  const answer = await deps.stripe.refunds.retrieve(r.stripeRefundId);
  const { outcome } = await db.transaction((tx) => applyRefund(tx, answer));
  await logOutbound({ provider: "stripe", type: "GET repair refund", externalId: `repair:${r.displayId}:${new Date().toISOString()}`, payload: { stripeId: answer.id, outcome }, refundId: r.id });
  return { displayId: r.displayId, outcome };
}

export type Reconciliation = Awaited<ReturnType<typeof reconcileWithStripe>>;
