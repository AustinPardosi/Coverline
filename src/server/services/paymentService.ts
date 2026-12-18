import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { payableNowCents } from "@/domain/engine";
import { NotFoundError, NothingToPayError, StripeRefusedError, StripeUnavailableError } from "@/domain/errors";
import { db } from "@/server/db/client";
import { ledgerEntries, payments, policies } from "@/server/db/schema";
import { idempotencyKey, stripeRefused, type StripeCheckoutSession, type StripeDispute, type StripeGateway, type StripePaymentIntent } from "@/server/integrations/stripe";
import { ensureStripeCustomer } from "./customerService";
import { logOutbound } from "./eventService";
import { isUuid } from "@/lib/utils";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Payment = typeof payments.$inferSelect;
type PaymentStatus = Payment["status"];
export type ApplyOutcome = "processed" | "already_applied" | "ignored_stale";


/** What the policyholder can pay now: amount due minus payments still pending. */
async function payableNow(policyId: string) {
  const [entries, rows] = await Promise.all([
    db.select({ amountCents: ledgerEntries.amountCents }).from(ledgerEntries).where(eq(ledgerEntries.policyId, policyId)),
    db.select({ amountCents: payments.amountCents, status: payments.status }).from(payments).where(eq(payments.policyId, policyId)),
  ]);
  return payableNowCents({ entries, payments: rows });
}

/** The customer's own policy, its Stripe Customer, and a new open payment row for the whole payable amount. */
async function openPayment(input: { policyId: string; customerId: string }, method: Payment["method"], stripe: StripeGateway) {
  const [policy] = isUuid(input.policyId)
    ? await db.select().from(policies).where(and(eq(policies.id, input.policyId), eq(policies.customerId, input.customerId)))
    : [];
  if (!policy) throw new NotFoundError();
  const amountCents = await payableNow(policy.id);
  if (amountCents <= 0) throw new NothingToPayError();
  const stripeCustomerId = await ensureStripeCustomer(policy.customerId, stripe);
  if (!stripeCustomerId) throw new StripeUnavailableError();

  const [payment] = await db.insert(payments).values({ policyId: policy.id, amountCents, method }).returning();
  return { policy, stripeCustomerId, payment, amountCents };
}

/**
 * "Pay by card": an open payment row for the whole payable amount, then a fresh Checkout Session
 * carrying the row's ID. Every click is a new row, a new session and a new idempotency key.
 */
export async function startCardPayment(input: { policyId: string; customerId: string }, deps: { stripe: StripeGateway; appUrl: string }) {
  const { policy, stripeCustomerId, payment, amountCents } = await openPayment(input, "card", deps.stripe);
  const params = {
    mode: "payment" as const,
    allowed_payment_method_types: ["card" as const],
    adaptive_pricing: { enabled: false },
    customer: stripeCustomerId,
    line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: amountCents, product_data: { name: `Premium for ${policy.policyNumber}` } } }],
    payment_intent_data: { metadata: { payment_id: payment.id } },
    metadata: { payment_id: payment.id },
    success_url: `${deps.appUrl}/account/payments/return?payment=${payment.id}`,
    cancel_url: `${deps.appUrl}/account/policies/${policy.id}`,
  };
  const key = idempotencyKey(payment, "create");
  let session: StripeCheckoutSession;
  try {
    session = await deps.stripe.checkout.sessions.create(params, { idempotencyKey: key });
  } catch (error) {
    // The customer never saw a session; if Stripe made one anyway, it expires and finds this row by metadata.
    await db.update(payments).set({ status: "canceled", updatedAt: sql`now()` }).where(eq(payments.id, payment.id));
    const message = error instanceof Error ? error.message : String(error);
    await logOutbound({ provider: "stripe", type: "POST /v1/checkout/sessions", externalId: key, payload: { request: params }, error: message, paymentId: payment.id });
    throw new StripeUnavailableError();
  }
  await db.update(payments).set({ stripeCheckoutSessionId: session.id, updatedAt: sql`now()` }).where(eq(payments.id, payment.id));
  await logOutbound({ provider: "stripe", type: "POST /v1/checkout/sessions", externalId: session.id, payload: { request: params, idempotencyKey: key }, paymentId: payment.id });
  return { paymentId: payment.id, url: session.url! };
}

const TEST_BANK_TOKEN = {
  success: "pm_usBankAccount_success",
  processing: "pm_usBankAccount_processing", // stays pending
  insufficient_funds: "pm_usBankAccount_insufficientFunds", // fails a little later
} as const;
export type TestBankOutcome = keyof typeof TEST_BANK_TOKEN;

/**
 * "Pay by bank (test)": an open payment row, then a PaymentIntent created and confirmed on the server
 * with one of Stripe's test bank tokens. Stripe answers `processing` at once, which is applied with the
 * webhook's own function (pending); success or failure arrive later by webhook.
 */
export async function startBankPayment(
  input: { policyId: string; customerId: string; testOutcome: TestBankOutcome },
  deps: { stripe: StripeGateway; request: { ipAddress: string; userAgent: string } },
) {
  const { stripeCustomerId, payment, amountCents } = await openPayment(input, "us_bank_account", deps.stripe);
  return confirmOnServer(
    payment,
    {
      amount: amountCents,
      currency: "usd",
      allowed_payment_method_types: ["us_bank_account"],
      payment_method: TEST_BANK_TOKEN[input.testOutcome],
      confirm: true,
      mandate_data: { customer_acceptance: { type: "online", online: { ip_address: deps.request.ipAddress, user_agent: deps.request.userAgent } } },
      customer: stripeCustomerId,
      metadata: { payment_id: payment.id },
    },
    deps,
  );
}

/**
 * The seed and the demo scenarios: the whole payable amount, by a card PaymentIntent confirmed on the
 * server with Stripe's test card `pm_card_visa`. It succeeds at once, so the payment line posts here,
 * through the webhook's own function; the webhook that follows finds it `already_applied`.
 */
/** Stripe's server-side test cards: `pm_card_createDispute` succeeds, then Stripe disputes it at once. */
export type TestCard = "pm_card_visa" | "pm_card_createDispute";

export async function payByTestCard(
  input: { policyId: string; customerId: string },
  deps: { stripe: StripeGateway },
  paymentMethod: TestCard = "pm_card_visa",
) {
  const { stripeCustomerId, payment, amountCents } = await openPayment(input, "card", deps.stripe);
  const paid = await confirmOnServer(
    payment,
    {
      amount: amountCents,
      currency: "usd",
      allowed_payment_method_types: ["card"],
      payment_method: paymentMethod,
      confirm: true,
      customer: stripeCustomerId,
      metadata: { payment_id: payment.id },
    },
    deps,
  );
  if (paymentMethod === "pm_card_createDispute") await applyDisputesOf(paid.intentId, deps);
  return paid;
}

/** Disputes Stripe already holds on a PaymentIntent, applied now like the webhook would; the webhook then finds them done. */
export async function applyDisputesOf(intentId: string, deps: { stripe: StripeGateway }) {
  const { data } = await deps.stripe.disputes.list({ payment_intent: intentId });
  let outcome: "processed" | "already_applied" | "ignored_unknown" = "ignored_unknown";
  for (const dispute of data) {
    const applied = (await db.transaction((tx) => applyDispute(tx, dispute))).outcome;
    if (applied === "processed" || outcome === "ignored_unknown") outcome = applied;
  }
  return outcome;
}

/** Create and confirm the PaymentIntent for an open payment row (outside any transaction), then apply Stripe's answer. */
async function confirmOnServer(payment: Payment, params: Stripe.PaymentIntentCreateParams, deps: { stripe: StripeGateway }) {
  const key = idempotencyKey(payment, "create");
  let intent: StripePaymentIntent;
  try {
    intent = await deps.stripe.paymentIntents.create(params, { idempotencyKey: key });
  } catch (error) {
    // Unlike an unseen Checkout Session, a confirmed PaymentIntent can still collect money,
    // so the row stays open for its webhook to find by metadata.
    const message = error instanceof Error ? error.message : String(error);
    await logOutbound({ provider: "stripe", type: "POST /v1/payment_intents", externalId: key, payload: { request: params }, error: message, paymentId: payment.id });
    throw new StripeUnavailableError("Stripe did not answer. If the payment started, it shows on this page shortly; otherwise try again.");
  }
  await logOutbound({ provider: "stripe", type: "POST /v1/payment_intents", externalId: intent.id, payload: { request: params, idempotencyKey: key, status: intent.status }, paymentId: payment.id });
  await db.transaction((tx) => applyPaymentIntent(tx, intent));
  const [{ status }] = await db.select({ status: payments.status }).from(payments).where(eq(payments.id, payment.id));
  return { paymentId: payment.id, status, intentId: intent.id };
}

/**
 * Broker: cancel a bank payment stuck pending, in Stripe first (outside any transaction), then apply
 * the PaymentIntent Stripe returns (canceled). The policy can then be paid again or cancelled.
 */
export async function cancelPendingPayment(paymentId: string, deps: { stripe: StripeGateway }) {
  const [payment] = isUuid(paymentId) ? await db.select().from(payments).where(eq(payments.id, paymentId)) : [];
  if (!payment || payment.status !== "pending" || !payment.stripePaymentIntentId) throw new NotFoundError("Pending payment");

  const key = idempotencyKey(payment, "cancel");
  const type = "POST /v1/payment_intents/:id/cancel";
  let intent: StripePaymentIntent;
  try {
    intent = await deps.stripe.paymentIntents.cancel(payment.stripePaymentIntentId, undefined, { idempotencyKey: key });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await logOutbound({ provider: "stripe", type, externalId: key, payload: { paymentIntent: payment.stripePaymentIntentId }, error: message, paymentId: payment.id });
    // A bank debit already sent to the bank can't be cancelled any more; its webhook settles it.
    if (stripeRefused(error)) throw new StripeRefusedError(`Stripe refused to cancel ${payment.displayId}: ${message.replace(/^\[req_\w+\] /, "")} It stays pending until the bank answers.`); // the log keeps the request ID
    throw new StripeUnavailableError("Stripe did not cancel it, so the payment is still pending. Try again.");
  }
  // Keyed by the idempotency key: the PaymentIntent's ID already keys the row of the call that created it.
  await logOutbound({ provider: "stripe", type, externalId: key, payload: { paymentIntent: intent.id, status: intent.status }, paymentId: payment.id });
  await db.transaction((tx) => applyPaymentIntent(tx, intent));
  return { policyId: payment.policyId };
}

/** Stripe statuses that wait for the business to answer: a dispute, or an inquiry before it becomes one. */
export const AWAITING_RESPONSE = new Set(["needs_response", "warning_needs_response"]);

/**
 * Broker: answer a dispute. Stripe sends the evidence to the card issuer (`submit: true`) and answers with the dispute
 * under review, applied at once; the outcome arrives later by webhook. In the sandbox the text `winning_evidence` or
 * `losing_evidence` decides the outcome.
 */
export async function submitDisputeEvidence(paymentId: string, input: { text: string }, deps: { stripe: StripeGateway }) {
  // The evidence is in the key: sending the same text again is a retry with the same key, edited text is a new attempt
  // with a new one (Stripe refuses a key reused with other parameters).
  const action = `dispute-evidence-${createHash("sha256").update(input.text).digest("hex").slice(0, 12)}`;
  return respondToDispute(paymentId, action, "POST /v1/disputes/:id", deps, (id, key) =>
    deps.stripe.disputes.update(id, { evidence: { uncategorized_text: input.text }, submit: true }, { idempotencyKey: key }),
  );
}

/** Broker: accept a dispute. Stripe closes it as lost; the dispute line stays, so the amount stays due. */
export async function acceptDispute(paymentId: string, deps: { stripe: StripeGateway }) {
  return respondToDispute(paymentId, "dispute-close", "POST /v1/disputes/:id/close", deps, (id, key) => deps.stripe.disputes.close(id, undefined, { idempotencyKey: key }));
}

async function respondToDispute(
  paymentId: string,
  action: string,
  type: string, // the integration log's name for the call
  deps: { stripe: StripeGateway },
  call: (disputeId: string, key: string) => Promise<StripeDispute>,
) {
  const [payment] = isUuid(paymentId) ? await db.select().from(payments).where(eq(payments.id, paymentId)) : [];
  if (!payment?.stripeDisputeId || !AWAITING_RESPONSE.has(payment.disputeStatus ?? "")) throw new NotFoundError("Dispute waiting for a response");

  const key = idempotencyKey(payment, action);
  let dispute: StripeDispute;
  try {
    dispute = await call(payment.stripeDisputeId, key);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await logOutbound({ provider: "stripe", type, externalId: key, payload: { dispute: payment.stripeDisputeId }, error: message, paymentId: payment.id });
    if (stripeRefused(error)) throw new StripeRefusedError(`Stripe refused: ${message.replace(/^\[req_\w+\] /, "")}`);
    throw new StripeUnavailableError("Stripe did not answer, so nothing changed. Try again.");
  }
  await logOutbound({ provider: "stripe", type, externalId: key, payload: { dispute: dispute.id, status: dispute.status }, paymentId: payment.id });
  await db.transaction((tx) => applyDispute(tx, dispute));
  return { policyId: payment.policyId };
}

/** The payment a Stripe object belongs to: by its Stripe ID, else by our ID in its metadata. Null = not in this database. */
async function findPayment(tx: Tx, by: { intentId?: string; sessionId?: string; paymentId?: string }) {
  const stripeId = by.intentId ? eq(payments.stripePaymentIntentId, by.intentId) : eq(payments.stripeCheckoutSessionId, by.sessionId!);
  const [found] = await tx.select().from(payments).where(stripeId);
  if (found) return found;
  if (!by.paymentId || !isUuid(by.paymentId)) return null;
  const [byMetadata] = await tx.select().from(payments).where(eq(payments.id, by.paymentId));
  return byMetadata ?? null;
}

/** Lock the payment's policy (every ledger write does), then read the payment again under the lock. */
async function lockPayment(tx: Tx, payment: Payment) {
  await tx.select({ id: policies.id }).from(policies).where(eq(policies.id, payment.policyId)).for("update");
  const [fresh] = await tx.select().from(payments).where(eq(payments.id, payment.id));
  return fresh;
}

// Payments move forward only. failed -> succeeded is the same PaymentIntent paid on a second try.
export const FORWARD: Record<PaymentStatus, PaymentStatus[]> = {
  open: ["pending", "succeeded", "failed", "canceled"],
  pending: ["succeeded", "failed", "canceled"],
  failed: ["succeeded"],
  succeeded: [],
  canceled: [],
};

export function statusOf(intent: StripePaymentIntent): PaymentStatus | null {
  if (intent.status === "succeeded") return "succeeded";
  if (intent.status === "processing") return "pending";
  if (intent.status === "canceled") return "canceled";
  if (intent.status === "requires_payment_method" && intent.last_payment_error) return "failed";
  return null; // not paid yet: nothing to record
}

/** Compare-and-set the payment's status; on success, post its payment line in the same transaction. */
async function moveTo(tx: Tx, payment: Payment, to: PaymentStatus | null, extra: Partial<Payment> = {}): Promise<ApplyOutcome> {
  if (to === payment.status) return "already_applied";
  if (!to || !FORWARD[payment.status].includes(to)) return "ignored_stale";
  const moved = await tx
    .update(payments)
    .set({ ...extra, status: to, updatedAt: sql`now()` })
    .where(and(eq(payments.id, payment.id), eq(payments.status, payment.status)))
    .returning({ id: payments.id });
  if (moved.length === 0) throw new Error(`${payment.displayId} changed while applying; Stripe's retry will apply it again`);
  if (to === "succeeded") {
    await tx
      .insert(ledgerEntries)
      .values({
        policyId: payment.policyId,
        type: "payment",
        amountCents: -payment.amountCents,
        effectiveDate: sql`(now() at time zone 'utc')::date`,
        paymentId: payment.id,
        description: `Payment ${payment.displayId} by ${payment.method === "us_bank_account" ? "bank" : "card"}`,
      })
      .onConflictDoNothing({ target: ledgerEntries.paymentId, where: sql`type = 'payment'` }); // already posted
  }
  return "processed";
}

/**
 * Apply a PaymentIntent retrieved from Stripe. The webhook and every action that gets a PaymentIntent
 * back (bank confirm, cancel) use this, so whichever comes second finds it already applied.
 */
export async function applyPaymentIntent(tx: Tx, intent: StripePaymentIntent) {
  const found = await findPayment(tx, { intentId: intent.id, paymentId: intent.metadata?.payment_id });
  if (!found) return { outcome: "ignored_unknown" as const, paymentId: null };
  const payment = await lockPayment(tx, found);
  if (intent.amount !== payment.amountCents || intent.currency !== "usd") {
    throw new Error(`Stripe ${intent.id} is ${intent.amount} ${intent.currency}, ${payment.displayId} is ${payment.amountCents} usd`);
  }
  const failed = statusOf(intent) === "failed";
  const outcome = await moveTo(tx, payment, statusOf(intent), {
    stripePaymentIntentId: intent.id,
    failureCode: failed ? (intent.last_payment_error?.code ?? null) : null,
    failureMessage: failed ? (intent.last_payment_error?.message ?? null) : null,
  });
  return { outcome, paymentId: payment.id };
}

/** completed: remember the PaymentIntent (its own event posts the money). expired: the open payment is canceled. */
export async function applyCheckoutSession(tx: Tx, session: StripeCheckoutSession) {
  const found = await findPayment(tx, { sessionId: session.id, paymentId: session.metadata?.payment_id });
  if (!found) return { outcome: "ignored_unknown" as const, paymentId: null };
  const payment = await lockPayment(tx, found);
  if (session.status === "expired") return { outcome: await moveTo(tx, payment, "canceled"), paymentId: payment.id };

  const intentId = typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id ?? null);
  if (!intentId || payment.stripePaymentIntentId === intentId) return { outcome: "already_applied" as const, paymentId: payment.id };
  await tx
    .update(payments)
    .set({ stripeCheckoutSessionId: session.id, stripePaymentIntentId: intentId, updatedAt: sql`now()` })
    .where(eq(payments.id, payment.id));
  return { outcome: "processed" as const, paymentId: payment.id };
}

/** What a dispute moved, from its balance transactions: withdrawn from us, and reinstated if it was won. Fees excluded. */
export function disputeFunds(dispute: StripeDispute) {
  const withdrawn = -dispute.balance_transactions.reduce((total, bt) => total + Math.min(bt.amount, 0), 0);
  const reinstated = dispute.balance_transactions.reduce((total, bt) => total + Math.max(bt.amount, 0), 0);
  return { withdrawn, reinstated };
}

/**
 * Apply a card dispute retrieved from Stripe: record its status, then post what its balance transactions say moved.
 * Funds withdrawn post a `dispute` line (the customer owes the payment again); funds reinstated (won) post its mirror
 * `dispute_reversal`. Derived from Stripe's current state, so the events can arrive in any order. Idempotent.
 */
export async function applyDispute(tx: Tx, dispute: StripeDispute) {
  const intentId = typeof dispute.payment_intent === "string" ? dispute.payment_intent : (dispute.payment_intent?.id ?? null);
  const found = intentId ? await findPayment(tx, { intentId }) : null;
  if (!found) return { outcome: "ignored_unknown" as const, paymentId: null };
  const payment = await lockPayment(tx, found);
  if (payment.stripeDisputeId && payment.stripeDisputeId !== dispute.id) {
    throw new Error(`${payment.displayId} already has dispute ${payment.stripeDisputeId}; a second dispute ${dispute.id} needs handling by hand`);
  }

  const recorded = { stripeDisputeId: dispute.id, disputeStatus: dispute.status, disputeReason: dispute.reason, refundable: dispute.is_charge_refundable };
  const changed = (Object.keys(recorded) as (keyof typeof recorded)[]).some((k) => payment[k] !== recorded[k]);
  if (changed) await tx.update(payments).set({ ...recorded, updatedAt: sql`now()` }).where(eq(payments.id, payment.id));

  const { withdrawn, reinstated } = disputeFunds(dispute);
  // Checked under the policy lock rather than left to the unique index: a refused insert would still use up an L- number.
  const lines = await tx.select().from(ledgerEntries).where(and(eq(ledgerEntries.paymentId, payment.id), inArray(ledgerEntries.type, ["dispute", "dispute_reversal"])));
  let line = lines.find((l) => l.type === "dispute");
  const today = sql`(now() at time zone 'utc')::date`;
  let posted = false;
  if (withdrawn > 0 && !line) {
    [line] = await tx
      .insert(ledgerEntries)
      .values({
        policyId: payment.policyId,
        type: "dispute",
        amountCents: withdrawn,
        effectiveDate: today,
        paymentId: payment.id,
        description: `Payment ${payment.displayId} disputed by the cardholder (${dispute.reason}), so it is due again`,
      })
      .returning();
    posted = true;
  }
  if (reinstated > 0 && !lines.some((l) => l.type === "dispute_reversal")) {
    if (!line) throw new Error(`Stripe reinstated funds for ${dispute.id} but ${payment.displayId} has no dispute line`);
    await tx.insert(ledgerEntries).values({
      policyId: payment.policyId,
      type: "dispute_reversal",
      amountCents: -line.amountCents, // the mirror of the line it reverses
      effectiveDate: today,
      paymentId: payment.id,
      reversesEntryId: line.id,
      description: `Dispute on ${payment.displayId} won, so the payment counts again`,
    });
    posted = true;
  }
  return { outcome: changed || posted ? ("processed" as const) : ("already_applied" as const), paymentId: payment.id };
}

/** What Stripe holds for one payment: through its Checkout Session while we have no PaymentIntent ID. */
export async function retrieveFromStripe(p: Payment, stripe: StripeGateway) {
  const session = !p.stripePaymentIntentId && p.stripeCheckoutSessionId ? await stripe.checkout.sessions.retrieve(p.stripeCheckoutSessionId) : null;
  const intentId = p.stripePaymentIntentId ?? (typeof session?.payment_intent === "string" ? session.payment_intent : (session?.payment_intent?.id ?? null));
  const intent = intentId ? await stripe.paymentIntents.retrieve(intentId) : null;
  return { session, intent };
}

/**
 * Stripe's current state for one payment, retrieved fresh (outside the transaction) and applied with the
 * webhook's own functions: policy lock, compare-and-set, the payment line if due. Idempotent.
 */
export async function syncFromStripe(p: Payment, stripe: StripeGateway) {
  const { session, intent } = await retrieveFromStripe(p, stripe);
  const outcome = await db.transaction(async (tx) => {
    const recorded = session ? (await applyCheckoutSession(tx, session)).outcome : null;
    return intent ? (await applyPaymentIntent(tx, intent)).outcome : recorded;
  });
  return { stripeId: intent?.id ?? session?.id ?? null, outcome: outcome ?? ("already_applied" as const) };
}

/**
 * The page Checkout sends the policyholder back to: their own payment, and while it is still open,
 * Stripe's state applied now instead of waiting for the webhook (the webhook then finds it done).
 * Stripe not answering is logged and changes nothing: the webhook still settles it.
 */
export async function getReturnedPayment(paymentId: string, customerId: string, deps: { stripe: StripeGateway }) {
  const row = await getPaymentForCustomer(paymentId, customerId);
  if (row?.payment.status !== "open" || !row.payment.stripeCheckoutSessionId) return row;
  const log = { provider: "stripe" as const, type: "GET return page", externalId: `return:${paymentId}`, paymentId }; // one row per payment, however often the page refreshes
  try {
    const { stripeId, outcome } = await syncFromStripe(row.payment, deps.stripe);
    await logOutbound({ ...log, payload: { stripeId, outcome } });
  } catch (error) {
    await logOutbound({ ...log, payload: { stripeId: row.payment.stripeCheckoutSessionId }, error: error instanceof Error ? error.message : String(error) });
  }
  return getPaymentForCustomer(paymentId, customerId);
}

/** The policyholder's view of one of their payments, or null when it is not theirs. */
export async function getPaymentForCustomer(paymentId: string, customerId: string) {
  if (!isUuid(paymentId)) return null;
  const [row] = await db
    .select({ payment: payments, policyNumber: policies.policyNumber })
    .from(payments)
    .innerJoin(policies, eq(policies.id, payments.policyId))
    .where(and(eq(payments.id, paymentId), eq(policies.customerId, customerId)));
  return row ?? null;
}
