import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { NotFoundError } from "@/domain/errors";
import { db } from "@/server/db/client";
import { emailMessages, integrationEvents, payments, refunds } from "@/server/db/schema";
import type { StripeGateway } from "@/server/integrations/stripe";
import { applyCheckoutSession, applyDispute, applyPaymentIntent } from "./paymentService";
import { applyRefund } from "./refundService";

type Outbound = {
  provider: "stripe" | "mailtrap" | "openrouter";
  type: string; // e.g. "POST /v1/customers"
  externalId: string; // the ID the call returned, or the idempotency key when it failed
  payload: unknown;
  error?: string;
  paymentId?: string;
  refundId?: string;
  emailId?: string;
};

/** Every call Coverline makes to a sandbox gets an outbound row in the integration log. */
export async function logOutbound(call: Outbound) {
  const outcome = call.error ? "error" : "processed";
  await db
    .insert(integrationEvents)
    .values({ ...call, direction: "outbound", outcome })
    .onConflictDoUpdate({
      target: [integrationEvents.provider, integrationEvents.direction, integrationEvents.externalId],
      set: { deliveryCount: sql`${integrationEvents.deliveryCount} + 1`, lastReceivedAt: sql`now()`, outcome, error: call.error ?? null, payload: call.payload },
    });
}

type Event = typeof integrationEvents.$inferSelect;
export type EventFilter = { provider?: Event["provider"]; direction?: Event["direction"]; outcome?: NonNullable<Event["outcome"]> };

/** Newest first, with the payment, refund or email each row belongs to. */
export async function listIntegrationEvents(filter: EventFilter = {}, limit = 200) {
  const rows = await db
    .select({
      event: integrationEvents,
      payment: { label: payments.displayId, policyId: payments.policyId },
      refund: { label: refunds.displayId, policyId: refunds.policyId },
      email: { label: emailMessages.subject, policyId: emailMessages.policyId },
    })
    .from(integrationEvents)
    .leftJoin(payments, eq(payments.id, integrationEvents.paymentId))
    .leftJoin(refunds, eq(refunds.id, integrationEvents.refundId))
    .leftJoin(emailMessages, eq(emailMessages.id, integrationEvents.emailId))
    .where(
      and(
        filter.provider && eq(integrationEvents.provider, filter.provider),
        filter.direction && eq(integrationEvents.direction, filter.direction),
        filter.outcome && eq(integrationEvents.outcome, filter.outcome),
      ),
    )
    .orderBy(desc(integrationEvents.lastReceivedAt))
    .limit(limit);
  return rows.map(({ event, payment, refund, email }) => ({ ...event, link: [payment, refund, email].find((l) => l?.label) ?? null }));
}

/** Broker: run a stored Stripe event through the handler again. A handled one only counts the delivery. */
export async function replayEvent(id: string, deps: { stripe: StripeGateway }) {
  const [event] = z.uuid().safeParse(id).success
    ? await db
        .select()
        .from(integrationEvents)
        .where(and(eq(integrationEvents.id, id), eq(integrationEvents.provider, "stripe"), eq(integrationEvents.direction, "inbound")))
    : [];
  if (!event) throw new NotFoundError("Inbound Stripe event");
  return handleStripeEvent(event.payload as StripeEventLike, deps);
}

/** A verified Stripe event; only its ID, type and object ID are trusted. */
export type StripeEventLike = { id: string; type: string; data: { object: object } };

const PAYMENT_INTENT_EVENTS = new Set(["payment_intent.processing", "payment_intent.succeeded", "payment_intent.payment_failed", "payment_intent.canceled"]);
const SESSION_EVENTS = new Set(["checkout.session.completed", "checkout.session.expired"]);
const REFUND_EVENTS = new Set(["refund.created", "refund.updated", "refund.failed"]);
const DISPUTE_EVENTS = new Set(["charge.dispute.created", "charge.dispute.funds_withdrawn", "charge.dispute.funds_reinstated", "charge.dispute.closed"]);

/**
 * The inbound Stripe pipeline (signature already verified): retrieve the object fresh, outside any
 * transaction, then record the event and apply the object in one transaction. A duplicate of a handled
 * event only counts the delivery. Any error rolls back and is stored as `error` with a 500, so Stripe retries.
 */
export async function handleStripeEvent(event: StripeEventLike, deps: { stripe: StripeGateway }) {
  const objectId = (event.data.object as { id: string }).id;
  try {
    const object = PAYMENT_INTENT_EVENTS.has(event.type)
      ? { intent: await deps.stripe.paymentIntents.retrieve(objectId) }
      : SESSION_EVENTS.has(event.type)
        ? { session: await deps.stripe.checkout.sessions.retrieve(objectId) }
        : REFUND_EVENTS.has(event.type)
          ? { refund: await deps.stripe.refunds.retrieve(objectId) }
          : DISPUTE_EVENTS.has(event.type)
            ? { dispute: await deps.stripe.disputes.retrieve(objectId) }
            : null;

    let duplicate = false;
    const outcome = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(integrationEvents)
        .values({ provider: "stripe", direction: "inbound", externalId: event.id, type: event.type, payload: event })
        .onConflictDoUpdate({
          target: [integrationEvents.provider, integrationEvents.direction, integrationEvents.externalId],
          set: { deliveryCount: sql`${integrationEvents.deliveryCount} + 1`, lastReceivedAt: sql`now()` },
        })
        .returning({ id: integrationEvents.id, outcome: integrationEvents.outcome });
      if (row.outcome && row.outcome !== "error") {
        duplicate = true; // handled before: only the delivery was counted
        return row.outcome;
      }

      const result: { outcome: NonNullable<Event["outcome"]>; paymentId?: string | null; refundId?: string | null } = object?.intent
        ? await applyPaymentIntent(tx, object.intent)
        : object?.session
          ? await applyCheckoutSession(tx, object.session)
          : object?.refund
            ? await applyRefund(tx, object.refund)
            : object?.dispute
              ? await applyDispute(tx, object.dispute)
              : { outcome: "ignored_type" };
      await tx
        .update(integrationEvents)
        .set({ outcome: result.outcome, error: null, paymentId: result.paymentId ?? null, refundId: result.refundId ?? null })
        .where(eq(integrationEvents.id, row.id));
      return result.outcome;
    });
    return duplicate ? { status: 200, outcome, duplicate } : { status: 200, outcome };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Stripe event ${event.id} (${event.type}) failed:`, error);
    await db
      .insert(integrationEvents)
      .values({ provider: "stripe", direction: "inbound", externalId: event.id, type: event.type, payload: event, outcome: "error", error: message })
      .onConflictDoUpdate({
        target: [integrationEvents.provider, integrationEvents.direction, integrationEvents.externalId],
        set: { deliveryCount: sql`${integrationEvents.deliveryCount} + 1`, lastReceivedAt: sql`now()`, outcome: "error", error: message },
        setWhere: sql`${integrationEvents.outcome} = 'error'`, // never downgrade a handled event
      });
    return { status: 500, outcome: "error" as const };
  }
}
