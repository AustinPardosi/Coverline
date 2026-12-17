import { desc, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { integrationEvents } from "@/server/db/schema";

type Outbound = {
  provider: "stripe" | "mailtrap" | "openrouter";
  type: string; // e.g. "POST /v1/customers"
  externalId: string; // the ID the call returned, or the idempotency key when it failed
  payload: unknown;
  error?: string;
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
