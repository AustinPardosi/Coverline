"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/server/auth/guards";
import { getStripe } from "@/server/integrations/stripe";
import { reconcileWithStripe, repairFromStripe, type Reconciliation } from "@/server/services/reconciliationService";
import { toFailure, type ActionResult } from "./result";

export type ReconcileState = ActionResult<{ report: Reconciliation; ranAt: string; repaired: string | null }> | null;

const Repair = z.object({ kind: z.enum(["payment", "refund", "dispute"]), id: z.uuid() });

/** Run the reconciliation; with `repair=<kind>:<id>`, first apply Stripe's state to that one row (its missed webhook). */
export async function reconcile(_previous: ReconcileState, formData: FormData): Promise<ReconcileState> {
  await requireRole("broker");
  try {
    let repaired: string | null = null;
    const repair = formData.get("repair");
    if (typeof repair === "string") {
      const [kind, id] = repair.split(":");
      const input = Repair.safeParse({ kind, id });
      if (!input.success) return { ok: false, error: { code: "NotFoundError", message: "Row to repair not found." } };
      const { displayId, outcome } = await repairFromStripe(input.data.kind, input.data.id, { stripe: getStripe() });
      repaired = outcome === "processed" ? `${displayId}: Stripe's state applied.` : `${displayId}: already up to date (${outcome.replace(/_/g, " ")}).`;
      revalidatePath("/broker", "layout");
    }
    const report = await reconcileWithStripe({ stripe: getStripe() });
    return { ok: true, data: { report, ranAt: new Date().toISOString(), repaired } };
  } catch (error) {
    return toFailure(error);
  }
}
