"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/server/auth/guards";
import { getStripe } from "@/server/integrations/stripe";
import * as refundService from "@/server/services/refundService";
import { toFailure, type ActionResult } from "./result";

const RefundCreditInput = z.object({ policyId: z.uuid(), expectedRefundCents: z.number().int().positive() });

/** "Refund credit": the amount on the button is compared with the refundable credit under the policy lock. */
export async function refundCredit(policyId: string, expectedRefundCents: number): Promise<ActionResult<null>> {
  const session = await requireRole("broker");
  const input = RefundCreditInput.safeParse({ policyId, expectedRefundCents });
  if (!input.success) return { ok: false, error: { code: "NotFoundError", message: "Policy not found." } };
  try {
    const { refunds } = await refundService.refundCredit(policyId, { expectedRefundCents }, session.userId, { stripe: getStripe() });
    revalidatePath(`/broker/policies/${policyId}`);
    if (refunds.length === 0) return { ok: false, error: { code: "NothingToRefund", message: "Nothing to refund: the credit is already on its way back." } };
    const refused = refunds.find((r) => r.status === "failed");
    if (refused) return { ok: false, error: { code: "StripeRefused", message: `Stripe refused ${refused.displayId}; its row says why. The credit is still refundable.` } };
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error);
  }
}

/** "Retry refund": resend a refund Stripe never answered, with the same key. */
export async function retryRefund(refundId: string): Promise<ActionResult<null>> {
  await requireRole("broker");
  if (!z.uuid().safeParse(refundId).success) return { ok: false, error: { code: "NotFoundError", message: "Refund to retry not found." } };
  try {
    const { policyId } = await refundService.retryRefund(refundId, { stripe: getStripe() });
    revalidatePath(`/broker/policies/${policyId}`);
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error);
  }
}
