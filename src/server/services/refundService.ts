import { and, eq, isNull, sql } from "drizzle-orm";
import { planRefundAllocation, refundableCreditCents } from "@/domain/engine";
import { NotFoundError, PolicyChangedError, StripeUnavailableError } from "@/domain/errors";
import type { Cents, PolicyState } from "@/domain/types";
import { db } from "@/server/db/client";
import { ledgerEntries, payments, policies, refunds } from "@/server/db/schema";
import { idempotencyKey, stripeRefused, type StripeGateway, type StripeRefund } from "@/server/integrations/stripe";
import { logOutbound } from "./eventService";
import type { ApplyOutcome } from "./paymentService";
import { lockAndLoad } from "./policyService";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Refund = typeof refunds.$inferSelect;
type RefundStatus = Refund["status"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Broker: "Refund credit". Under the policy lock, the refundable credit (credit - refunds still pending)
 * becomes one refund row per allocation slice; the Stripe refunds go out after commit. Nothing
 * refundable = nothing happens. A credit refunded again after a failure gets new rows, so new keys.
 */
export async function refundCredit(policyId: string, input: { expectedRefundCents: Cents }, actorUserId: string, deps: { stripe: StripeGateway }) {
  const rows = await db.transaction(async (tx) => {
    const state = await lockAndLoad(tx, policyId);
    const amountCents = refundableCreditCents(state);
    if (amountCents === 0) return [];
    if (amountCents !== input.expectedRefundCents) throw new PolicyChangedError();
    return createRefunds(tx, state, amountCents, { actorUserId });
  });
  return sendRefunds(rows, deps);
}

/**
 * Inside the caller's transaction, after its policy lock: one refund row per allocation slice
 * (succeeded payments, most left to refund first). `transactionId` = the cancellation that caused it.
 */
export async function createRefunds(tx: Tx, state: PolicyState, amountCents: Cents, by: { actorUserId: string; transactionId?: string }) {
  if (amountCents === 0) return [];
  const slices = planRefundAllocation(state, amountCents);
  return tx
    .insert(refunds)
    .values(slices.map((s) => ({ policyId: state.policy.id, paymentId: s.paymentId, amountCents: s.amountCents, requestedByUserId: by.actorUserId, transactionId: by.transactionId })))
    .returning();
}

/** After commit: one Stripe refund per row. One Stripe never answered stays pending for "Retry refund"; one Stripe refused is failed. Never throws. */
export async function sendRefunds(rows: Refund[], deps: { stripe: StripeGateway }) {
  const sent = [];
  for (const refund of rows) {
    try {
      sent.push(await sendRefund(refund, deps));
    } catch (error) {
      if (!(error instanceof StripeUnavailableError)) {
        // Stripe answered but applying it failed (e.g. its amount is not ours). The change that started this
        // refund is saved, so carry on with the rest: the row stays pending with why, for "Retry refund"
        // (same key, same Stripe refund) or for its webhook.
        console.error(`${refund.displayId} after commit:`, error);
        const reason = error instanceof Error ? error.message : String(error);
        await db.update(refunds).set({ failureReason: reason, updatedAt: sql`now()` }).where(and(eq(refunds.id, refund.id), isNull(refunds.stripeRefundId)));
      }
      sent.push({ displayId: refund.displayId, amountCents: refund.amountCents, status: refund.status }); // waits for "Retry refund"
    }
  }
  return { refunds: sent };
}

/** Broker: "Retry refund", only for a refund whose Stripe call never got an answer: the same request with the same key. */
export async function retryRefund(refundId: string, deps: { stripe: StripeGateway }) {
  const [refund] = UUID.test(refundId) ? await db.select().from(refunds).where(eq(refunds.id, refundId)) : [];
  if (!refund || refund.status !== "pending" || refund.stripeRefundId) throw new NotFoundError("Refund to retry");
  const { status } = await sendRefund(refund, deps);
  return { policyId: refund.policyId, status };
}

/**
 * One Stripe refund for one refund row, outside any transaction. Stripe's answer is applied at once with
 * the webhook's own function. No answer: the row stays pending with the error for "Retry refund", and this throws.
 * Refused (e.g. the charge was already refunded): the row fails with Stripe's message and posts nothing, so the
 * credit is refundable again; resending the same request could never work.
 */
async function sendRefund(refund: Refund, deps: { stripe: StripeGateway }) {
  const [payment] = await db.select({ intentId: payments.stripePaymentIntentId }).from(payments).where(eq(payments.id, refund.paymentId));
  const params = { payment_intent: payment.intentId!, amount: refund.amountCents, metadata: { refund_id: refund.id } };
  const key = idempotencyKey(refund, "create");
  const type = "POST /v1/refunds";
  let answer: StripeRefund;
  try {
    answer = await deps.stripe.refunds.create(params, { idempotencyKey: key });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await logOutbound({ provider: "stripe", type, externalId: key, payload: { request: params }, error: message, refundId: refund.id });
    if (stripeRefused(error)) {
      await db
        .update(refunds)
        .set({ status: "failed", failureReason: message, updatedAt: sql`now()` })
        .where(and(eq(refunds.id, refund.id), eq(refunds.status, "pending"), isNull(refunds.stripeRefundId)));
      return { displayId: refund.displayId, amountCents: refund.amountCents, status: "failed" as const };
    }
    await db.update(refunds).set({ failureReason: message, updatedAt: sql`now()` }).where(and(eq(refunds.id, refund.id), isNull(refunds.stripeRefundId)));
    throw new StripeUnavailableError(`Stripe did not answer, so ${refund.displayId} has not started. Retry it in a moment.`);
  }
  await logOutbound({ provider: "stripe", type, externalId: answer.id, payload: { request: params, idempotencyKey: key, status: answer.status }, refundId: refund.id });
  await db.transaction((tx) => applyRefund(tx, answer));
  const [{ status }] = await db.select({ status: refunds.status }).from(refunds).where(eq(refunds.id, refund.id));
  return { displayId: refund.displayId, amountCents: refund.amountCents, status };
}

/** The refund a Stripe Refund belongs to: by its Stripe ID, else by our ID in its metadata. Null = not in this database. */
async function findRefund(tx: Tx, stripeRefundId: string, refundId: string | undefined) {
  const [found] = await tx.select().from(refunds).where(eq(refunds.stripeRefundId, stripeRefundId));
  if (found) return found;
  if (!refundId || !UUID.test(refundId)) return null;
  const [byMetadata] = await tx.select().from(refunds).where(eq(refunds.id, refundId));
  return byMetadata ?? null;
}

export const STATUS: Record<string, RefundStatus> = { pending: "pending", requires_action: "pending", succeeded: "succeeded", failed: "failed", canceled: "canceled" };

// succeeded is not final for a refund: Stripe can report it failed later.
export const FORWARD: Record<RefundStatus, RefundStatus[]> = {
  pending: ["succeeded", "failed", "canceled"],
  succeeded: ["failed"],
  failed: [],
  canceled: [],
};

/**
 * Apply a Refund retrieved from Stripe. The webhook and the action that gets Stripe's answer use this,
 * so whichever comes second finds it already applied.
 */
export async function applyRefund(tx: Tx, answer: StripeRefund): Promise<{ outcome: ApplyOutcome | "ignored_unknown"; refundId: string | null }> {
  const found = await findRefund(tx, answer.id, answer.metadata?.refund_id);
  if (!found) return { outcome: "ignored_unknown", refundId: null };
  await tx.select({ id: policies.id }).from(policies).where(eq(policies.id, found.policyId)).for("update");
  const [refund] = await tx.select().from(refunds).where(eq(refunds.id, found.id));
  if (answer.amount !== refund.amountCents || answer.currency !== "usd") {
    throw new Error(`Stripe ${answer.id} is ${answer.amount} ${answer.currency}, ${refund.displayId} is ${refund.amountCents} usd`);
  }
  if (!refund.stripeRefundId) {
    await tx.update(refunds).set({ stripeRefundId: answer.id, failureReason: null, updatedAt: sql`now()` }).where(eq(refunds.id, refund.id));
  }

  const to = STATUS[answer.status ?? ""] ?? null;
  if (to === refund.status) return { outcome: "already_applied", refundId: refund.id };
  if (!to || !FORWARD[refund.status].includes(to)) return { outcome: "ignored_stale", refundId: refund.id };
  const moved = await tx
    .update(refunds)
    .set({ status: to, failureReason: to === "failed" ? (answer.failure_reason ?? "unknown") : null, updatedAt: sql`now()` })
    .where(and(eq(refunds.id, refund.id), eq(refunds.status, refund.status)))
    .returning({ id: refunds.id });
  if (moved.length === 0) throw new Error(`${refund.displayId} changed while applying; Stripe's retry will apply it again`);

  if (to === "succeeded") {
    await tx
      .insert(ledgerEntries)
      .values({
        policyId: refund.policyId,
        type: "refund",
        amountCents: refund.amountCents,
        effectiveDate: sql`(now() at time zone 'utc')::date`,
        transactionId: refund.transactionId,
        refundId: refund.id,
        description: `Refund ${refund.displayId}`,
      })
      .onConflictDoNothing({ target: ledgerEntries.refundId, where: sql`type = 'refund'` }); // already posted
  }
  if (to === "failed") {
    // Failed after it succeeded: undo the refund line so the credit is back. Failed before: nothing posted.
    const [line] = await tx
      .select()
      .from(ledgerEntries)
      .where(and(eq(ledgerEntries.refundId, refund.id), eq(ledgerEntries.type, "refund")));
    if (line) {
      await tx
        .insert(ledgerEntries)
        .values({
          policyId: refund.policyId,
          type: "refund_reversal",
          amountCents: -line.amountCents,
          effectiveDate: sql`(now() at time zone 'utc')::date`,
          transactionId: refund.transactionId,
          refundId: refund.id,
          reversesEntryId: line.id,
          description: `Refund ${refund.displayId} failed, so the credit is back`,
        })
        .onConflictDoNothing({ target: ledgerEntries.refundId, where: sql`type = 'refund_reversal'` }); // already posted
    }
  }
  return { outcome: "processed", refundId: refund.id };
}
