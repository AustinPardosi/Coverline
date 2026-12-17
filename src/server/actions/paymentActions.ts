"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/server/auth/guards";
import { getStripe } from "@/server/integrations/stripe";
import { cancelPendingPayment as cancelInStripe, startBankPayment, startCardPayment } from "@/server/services/paymentService";
import { toFailure, type ActionResult } from "./result";

const notFound = { ok: false as const, error: { code: "NotFoundError", message: "Policy not found." } };

/** "Pay by card": a fresh Checkout Session for the payable amount, then off to Stripe. */
export async function payByCard(policyId: string): Promise<ActionResult<never>> {
  const session = await requireRole("policyholder");
  const input = z.object({ policyId: z.uuid() }).safeParse({ policyId });
  if (!input.success || !session.customerId) return notFound;

  let url: string;
  try {
    ({ url } = await startCardPayment({ policyId, customerId: session.customerId }, { stripe: getStripe(), appUrl: process.env.APP_URL! }));
  } catch (error) {
    return toFailure(error);
  }
  redirect(url);
}

const BankInput = z.object({ policyId: z.uuid(), testOutcome: z.enum(["success", "processing", "insufficient_funds"]) });
type BankResult = ActionResult<{ paymentId: string; status: string }>;

/** "Pay by bank (test)": Stripe confirms on the server; the mandate records this request's IP and browser. */
export async function payByBank(policyId: string, _prev: BankResult | null, formData: FormData): Promise<BankResult> {
  const session = await requireRole("policyholder");
  const input = BankInput.safeParse({ policyId, testOutcome: formData.get("testOutcome") });
  if (!input.success || !session.customerId) return notFound;

  const h = await headers();
  const request = { ipAddress: h.get("x-forwarded-for")?.split(",")[0].trim() || "127.0.0.1", userAgent: h.get("user-agent") ?? "unknown" };
  try {
    const data = await startBankPayment({ ...input.data, customerId: session.customerId }, { stripe: getStripe(), request });
    revalidatePath(`/account/policies/${policyId}`);
    return { ok: true, data };
  } catch (error) {
    return toFailure(error);
  }
}

/** Broker: cancel a bank payment stuck pending, so the policy can be paid again or cancelled. */
export async function cancelPendingPayment(paymentId: string): Promise<ActionResult<null>> {
  await requireRole("broker");
  if (!z.uuid().safeParse(paymentId).success) return { ok: false, error: { code: "NotFoundError", message: "Pending payment not found." } };
  try {
    const { policyId } = await cancelInStripe(paymentId, { stripe: getStripe() });
    revalidatePath(`/broker/policies/${policyId}`);
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error);
  }
}
