"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/server/auth/guards";
import { issuePolicy } from "@/server/services/policyService";
import { toFailure, type ActionResult } from "./result";

const optionalText = z
  .string()
  .trim()
  .transform((v) => v || null)
  .nullish();

const IssueInput = z.object({
  legalName: z.string().trim().min(1, "Enter the customer's legal name."),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email.")),
  addressLine1: optionalText,
  city: optionalText,
  state: optionalText,
  postalCode: optionalText,
  industry: optionalText,
  termStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the term start."),
  includeCyber: z.preprocess((v) => v === "on", z.boolean()),
  expectedNetCents: z.coerce.number().int(),
});

/** T1. Success opens the new policy's workspace, which shows the policyholder login. */
export async function createCustomerAndIssuePolicy(_prev: ActionResult<never> | null, formData: FormData): Promise<ActionResult<never>> {
  const session = await requireRole("broker");
  const input = IssueInput.safeParse(Object.fromEntries(formData));
  if (!input.success) return { ok: false, error: { code: "invalid_input", message: input.error.issues[0].message } };

  const { termStartDate, includeCyber, expectedNetCents, ...customer } = input.data;
  let policyId: string;
  try {
    ({ policyId } = await issuePolicy({ customer, termStartDate, includeCyber, expectedNetCents }, session.userId));
  } catch (error) {
    return toFailure(error);
  }
  redirect(`/broker/policies/${policyId}?issued=1`);
}
