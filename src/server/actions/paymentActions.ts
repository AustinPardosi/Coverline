"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/server/auth/guards";
import { getStripe } from "@/server/integrations/stripe";
import { startCardPayment } from "@/server/services/paymentService";
import { toFailure, type ActionResult } from "./result";

/** "Pay by card": a fresh Checkout Session for the payable amount, then off to Stripe. */
export async function payByCard(policyId: string): Promise<ActionResult<never>> {
  const session = await requireRole("policyholder");
  const input = z.object({ policyId: z.uuid() }).safeParse({ policyId });
  if (!input.success || !session.customerId) return { ok: false, error: { code: "NotFoundError", message: "Policy not found." } };

  let url: string;
  try {
    ({ url } = await startCardPayment({ policyId, customerId: session.customerId }, { stripe: getStripe(), appUrl: process.env.APP_URL! }));
  } catch (error) {
    return toFailure(error);
  }
  redirect(url);
}
