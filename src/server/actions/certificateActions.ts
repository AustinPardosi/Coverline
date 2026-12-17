"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSignedIn } from "@/server/auth/guards";
import { issueCertificate as issue } from "@/server/services/certificateService";
import { toFailure, type ActionResult } from "./result";

const optional = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .max(max, tooLong)
    .transform((v) => v || null)
    .nullish()
    .transform((v) => v ?? null);

const Input = z.object({
  holderName: z.string().trim().min(2, "Enter who the certificate is for.").max(120, "Keep the name under 120 characters."),
  holderAddress: optional(200, "Keep the address under 200 characters."),
  description: optional(300, "Keep the description under 300 characters."),
  additionalInsured: z.preprocess((v) => v === "on", z.boolean()),
});

/** Broker or the policyholder who owns the policy. Returns the new certificate so the form can offer its download. */
export async function issueCertificate(policyId: string, _prev: unknown, formData: FormData): Promise<ActionResult<{ certificateId: string; displayId: string }>> {
  const session = await requireSignedIn();
  const input = Input.safeParse(Object.fromEntries(formData));
  if (!input.success) return { ok: false, error: { code: "invalid_input", message: input.error.issues[0].message } };
  try {
    const data = await issue(policyId, input.data, session, { appUrl: process.env.APP_URL! });
    revalidatePath(`/broker/policies/${policyId}`);
    revalidatePath(`/account/policies/${policyId}`);
    return { ok: true, data };
  } catch (error) {
    return toFailure(error);
  }
}
