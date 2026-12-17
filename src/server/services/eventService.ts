import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { integrationEvents } from "@/server/db/schema";
import type { StripeGateway } from "@/server/integrations/stripe";
import { applyCheckoutSession, applyPaymentIntent } from "./paymentService";

type Outbound = {
  provider: "stripe" | "mailtrap" | "openrouter";
  type: string; // e.g. "POST /v1/customers"
  externalId: string; // the ID the call returned, or the idempotency key when it failed
  payload: unknown;
  error?: string;
  paymentId?: string;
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

/** Newest first. */
export function listIntegrationEvents(limit = 100) {
  return db.select().from(integrationEvents).orderBy(desc(integrationEvents.lastReceivedAt)).limit(limit);
}

/** A verified Stripe event; only its ID, type and object ID are trusted. */
export type StripeEventLike = { id: string; type: string; data: { object: object } };

const PAYMENT_INTENT_EVENTS = new Set(["payment_intent.processing", "payment_intent.succeeded", "payment_intent.payment_failed", "payment_intent.canceled"]);
const SESSION_EVENTS = new Set(["checkout.session.completed", "checkout.session.expired"]);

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
        : null;

    const outcome = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(integrationEvents)
        .values({ provider: "stripe", direction: "inbound", externalId: event.id, type: event.type, payload: event })
        .onConflictDoUpdate({
          target: [integrationEvents.provider, integrationEvents.direction, integrationEvents.externalId],
          set: { deliveryCount: sql`${integrationEvents.deliveryCount} + 1`, lastReceivedAt: sql`now()` },
        })
        .returning({ id: integrationEvents.id, outcome: integrationEvents.outcome });
      if (row.outcome && row.outcome !== "error") return row.outcome; // handled before

      const result = object?.intent
        ? await applyPaymentIntent(tx, object.intent)
        : object?.session
          ? await applyCheckoutSession(tx, object.session)
          : { outcome: "ignored_type" as const, paymentId: null };
      await tx.update(integrationEvents).set({ outcome: result.outcome, error: null, paymentId: result.paymentId }).where(eq(integrationEvents.id, row.id));
      return result.outcome;
    });
    return { status: 200, outcome };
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
