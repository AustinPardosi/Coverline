"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/server/auth/guards";
import { getMailer } from "@/server/integrations/mailtrap";
import * as emailService from "@/server/services/emailService";
import { toFailure, type ActionResult } from "./result";

/** "Check emails": read the Mailtrap sandbox back and mark this policy's sent emails captured. */
export async function checkEmails(policyId: string): Promise<ActionResult<string>> {
  await requireRole("broker");
  if (!z.uuid().safeParse(policyId).success) return { ok: false, error: { code: "NotFoundError", message: "Policy not found." } };
  try {
    const { captured, notFound } = await emailService.checkEmails(policyId, { mailer: getMailer() });
    revalidatePath(`/broker/policies/${policyId}`);
    if (captured + notFound === 0) return { ok: true, data: "No sent email is waiting to be confirmed." };
    if (notFound === 0) return { ok: true, data: `Confirmed: ${captured} ${captured === 1 ? "email is" : "emails are"} in the sandbox.` };
    return { ok: true, data: `${captured} confirmed, ${notFound} not in the sandbox yet. It may still be arriving, or the free sandbox has pushed it out.` };
  } catch (error) {
    return toFailure(error);
  }
}

/** "Resend" on a failed email: the stored PDF, sent again. */
export async function resendEmail(emailId: string): Promise<ActionResult<null>> {
  await requireRole("broker");
  if (!z.uuid().safeParse(emailId).success) return { ok: false, error: { code: "NotFoundError", message: "Email not found." } };
  try {
    const { policyId } = await emailService.resendEmail(emailId, { mailer: getMailer() });
    revalidatePath(`/broker/policies/${policyId}`);
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error);
  }
}
