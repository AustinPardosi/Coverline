"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/server/auth/guards";
import { getStripe } from "@/server/integrations/stripe";
import { replayEvent as replay } from "@/server/services/eventService";
import { toFailure, type ActionResult } from "./result";

/** Broker: run a stored Stripe event through the webhook handler again. */
export async function replayEvent(integrationEventId: string): Promise<ActionResult<{ message: string }>> {
  await requireRole("broker");
  try {
    const result = await replay(integrationEventId, { stripe: getStripe() });
    revalidatePath("/broker/integrations");
    if (result.status !== 200) return { ok: false, error: { code: "replay_failed", message: "It failed again; the row shows the error." } };
    const message = "duplicate" in result ? "Duplicate ignored: already handled, nothing changed." : `Processed now: ${result.outcome.replace(/_/g, " ")}.`;
    return { ok: true, data: { message } };
  } catch (error) {
    return toFailure(error);
  }
}
