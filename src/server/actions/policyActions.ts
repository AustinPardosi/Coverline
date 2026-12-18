"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { GL_LIMITS, type GlLimit } from "@/domain/rating";
import { requireRole } from "@/server/auth/guards";
import { getStripe } from "@/server/integrations/stripe";
import * as aiService from "@/server/services/aiService";
import * as policyService from "@/server/services/policyService";
import * as scenarioService from "@/server/services/scenarioService";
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
  annualRevenue: z.coerce // whole dollars: cents = dollars x 100, an integer
    .number("Enter the customer's annual revenue.")
    .int("Enter the annual revenue in whole dollars.")
    .min(1, "Enter the customer's annual revenue.")
    .max(1_000_000_000, "Revenue over $1,000,000,000 needs a quote, not this form."),
  expectedNetCents: z.coerce.number().int(),
});

/** T1. Success opens the new policy's workspace, which shows the policyholder login. */
export async function createCustomerAndIssuePolicy(_prev: ActionResult<never> | null, formData: FormData): Promise<ActionResult<never>> {
  const session = await requireRole("broker");
  const input = IssueInput.safeParse(Object.fromEntries(formData));
  if (!input.success) return { ok: false, error: { code: "invalid_input", message: input.error.issues[0].message } };

  const { termStartDate, includeCyber, annualRevenue, expectedNetCents, ...customer } = input.data;
  let policyId: string;
  try {
    ({ policyId } = await policyService.issuePolicy({ customer, termStartDate, includeCyber, annualRevenueCents: annualRevenue * 100, expectedNetCents }, session.userId));
  } catch (error) {
    return toFailure(error);
  }
  redirect(`/broker/policies/${policyId}?issued=1`);
}

/** Demo scenarios: a fresh Acme Robotics policy in one of the golden states, then open it. The name is bound on the server but still checked. */
export async function createScenarioPolicy(scenario: unknown): Promise<ActionResult<never>> {
  const session = await requireRole("broker");
  const name = z.enum(Object.keys(scenarioService.SCENARIOS) as [scenarioService.Scenario]).safeParse(scenario);
  if (!name.success) return { ok: false, error: { code: "invalid_input", message: "Pick a demo scenario." } };
  let policyId: string;
  try {
    ({ policyId } = await scenarioService.createScenarioPolicy(session.userId, { stripe: getStripe() }, name.data));
  } catch (error) {
    return toFailure(error);
  }
  redirect(`/broker/policies/${policyId}`);
}

const day = (message: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, message);
const AddCoverageInput = z.object({ code: z.enum(["GL", "CYBER"]), effectiveDate: day("Pick the effective date.") });
const Confirmed = z.object({ reason: z.string().trim().min(1, "Give a reason; it is kept on the timeline."), expectedNetCents: z.coerce.number().int() });
const invalid = (error: z.ZodError) => ({ ok: false as const, error: { code: "invalid_input", message: error.issues[0].message } });

/** A dialog pre-filled from an AI suggestion carries its id: link the transaction it became. The money already posted, so a failure here is only logged. */
async function linkSuggestion(formData: FormData, policyId: string, transactionDisplayId: string, confirmed: { effectiveDate: string; reason: string }) {
  const id = formData.get("aiSuggestionId");
  if (typeof id !== "string" || !id) return;
  await aiService.recordConfirmation(id, policyId, transactionDisplayId, confirmed).catch((error) => console.error("Could not link the AI suggestion:", error));
}

/** Preview T2: the plan Confirm will post, nothing written. */
export async function previewAddCoverage(policyId: string, formData: FormData): Promise<ActionResult<policyService.MoneyPreview>> {
  await requireRole("broker");
  const input = AddCoverageInput.safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    return { ok: true, data: await policyService.previewAddCoverage(policyId, input.data) };
  } catch (error) {
    return toFailure(error);
  }
}

/** Confirm T2 with the net the broker previewed. */
export async function addCoverage(policyId: string, formData: FormData): Promise<ActionResult<{ transactionDisplayId: string }>> {
  const session = await requireRole("broker");
  const input = AddCoverageInput.extend(Confirmed.shape).safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    const data = await policyService.addCoverage(policyId, input.data, session.userId);
    await linkSuggestion(formData, policyId, data.transactionDisplayId, { effectiveDate: input.data.effectiveDate, reason: input.data.reason });
    revalidatePath(`/broker/policies/${policyId}`);
    return { ok: true, data };
  } catch (error) {
    return toFailure(error);
  }
}

const CorrectionInput = z.object({ coverageId: z.string(), newEffectiveDate: day("Pick the new effective date.") });

/** Preview T3: the old charge reversed and the re-rated charge, nothing written. */
export async function previewCorrection(policyId: string, formData: FormData): Promise<ActionResult<policyService.MoneyPreview>> {
  await requireRole("broker");
  const input = CorrectionInput.safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    return { ok: true, data: await policyService.previewCorrection(policyId, input.data) };
  } catch (error) {
    return toFailure(error);
  }
}

/** Confirm T3 with the net the broker previewed. */
export async function correctEffectiveDate(policyId: string, formData: FormData): Promise<ActionResult<{ transactionDisplayId: string }>> {
  const session = await requireRole("broker");
  const input = CorrectionInput.extend(Confirmed.shape).safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    const data = await policyService.correctEffectiveDate(policyId, input.data, session.userId);
    await linkSuggestion(formData, policyId, data.transactionDisplayId, { effectiveDate: input.data.newEffectiveDate, reason: input.data.reason });
    revalidatePath(`/broker/policies/${policyId}`);
    return { ok: true, data };
  } catch (error) {
    return toFailure(error);
  }
}

const LimitChangeInput = z.object({ limit: z.enum(Object.keys(GL_LIMITS) as [GlLimit], "Pick the new limits."), effectiveDate: day("Pick the date the new limits start.") });

/** Preview: General Liability's stretch reversed and re-billed at the old and new limits, nothing written. */
export async function previewLimitChange(policyId: string, formData: FormData): Promise<ActionResult<policyService.MoneyPreview>> {
  await requireRole("broker");
  const input = LimitChangeInput.safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    return { ok: true, data: await policyService.previewLimitChange(policyId, input.data) };
  } catch (error) {
    return toFailure(error);
  }
}

/** Confirm the limit change with the net the broker previewed. */
export async function changeLimit(policyId: string, formData: FormData): Promise<ActionResult<{ transactionDisplayId: string }>> {
  const session = await requireRole("broker");
  const input = LimitChangeInput.extend(Confirmed.shape).safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    const data = await policyService.changeLimit(policyId, input.data, session.userId);
    await linkSuggestion(formData, policyId, data.transactionDisplayId, { effectiveDate: input.data.effectiveDate, reason: input.data.reason });
    revalidatePath(`/broker/policies/${policyId}`);
    return { ok: true, data };
  } catch (error) {
    return toFailure(error);
  }
}

const RemoveCoverageInput = z.object({ code: z.enum(["GL", "CYBER"], "Pick the coverage to remove."), effectiveDate: day("Pick the date the coverage ends.") });

/** Preview: the add-on's charge reversed and re-billed for the days it was in force, nothing written. */
export async function previewRemoveCoverage(policyId: string, formData: FormData): Promise<ActionResult<policyService.MoneyPreview>> {
  await requireRole("broker");
  const input = RemoveCoverageInput.safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    return { ok: true, data: await policyService.previewRemoveCoverage(policyId, input.data) };
  } catch (error) {
    return toFailure(error);
  }
}

/** Confirm the removal with the net the broker previewed. */
export async function removeCoverage(policyId: string, formData: FormData): Promise<ActionResult<{ transactionDisplayId: string }>> {
  const session = await requireRole("broker");
  const input = RemoveCoverageInput.extend(Confirmed.shape).safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    const data = await policyService.removeCoverage(policyId, input.data, session.userId);
    await linkSuggestion(formData, policyId, data.transactionDisplayId, { effectiveDate: input.data.effectiveDate, reason: input.data.reason });
    revalidatePath(`/broker/policies/${policyId}`);
    return { ok: true, data };
  } catch (error) {
    return toFailure(error);
  }
}

/** Preview the renewal: the next term's charges, on a new policy. */
export async function previewRenewal(policyId: string): Promise<ActionResult<policyService.MoneyPreview>> {
  await requireRole("broker");
  try {
    return { ok: true, data: await policyService.previewRenewal(policyId) };
  } catch (error) {
    return toFailure(error);
  }
}

/** Confirm the renewal with the net the broker previewed. */
export async function renewPolicy(policyId: string, formData: FormData): Promise<ActionResult<{ policyNumber: string }>> {
  const session = await requireRole("broker");
  const input = Confirmed.safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    const { policyNumber } = await policyService.renewPolicy(policyId, input.data, session.userId);
    revalidatePath(`/broker/policies/${policyId}`);
    revalidatePath("/broker");
    return { ok: true, data: { policyNumber } };
  } catch (error) {
    return toFailure(error);
  }
}

/** Preview the reinstatement: the cancellation undone line by line, nothing written. */
export async function previewReinstatement(policyId: string): Promise<ActionResult<policyService.MoneyPreview>> {
  await requireRole("broker");
  try {
    return { ok: true, data: await policyService.previewReinstatement(policyId) };
  } catch (error) {
    return toFailure(error);
  }
}

/** Confirm the reinstatement with the net the broker previewed. */
export async function reinstatePolicy(policyId: string, formData: FormData): Promise<ActionResult<{ transactionDisplayId: string }>> {
  const session = await requireRole("broker");
  const input = Confirmed.safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    const data = await policyService.reinstatePolicy(policyId, input.data, session.userId);
    revalidatePath(`/broker/policies/${policyId}`);
    revalidatePath("/broker");
    return { ok: true, data };
  } catch (error) {
    return toFailure(error);
  }
}

const CancellationInput = z.object({ cancelDate: day("Pick the cancel date."), basis: z.enum(["pro_rata", "short_rate"]).default("pro_rata") });
const ExpectedRefund = z.object({ expectedRefundCents: z.coerce.number().int().min(0) });

/** Preview T4: the return premiums and the refund they leave, nothing written. */
export async function previewCancellation(policyId: string, formData: FormData): Promise<ActionResult<policyService.MoneyPreview>> {
  await requireRole("broker");
  const input = CancellationInput.safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    return { ok: true, data: await policyService.previewCancellation(policyId, input.data) };
  } catch (error) {
    return toFailure(error);
  }
}

/** Confirm T4 with the net and the refund the broker previewed; the Stripe refunds start after commit. */
export async function cancelPolicy(policyId: string, formData: FormData): Promise<ActionResult<{ transactionDisplayId: string }>> {
  const session = await requireRole("broker");
  const input = CancellationInput.extend(Confirmed.shape).extend(ExpectedRefund.shape).safeParse(Object.fromEntries(formData));
  if (!input.success) return invalid(input.error);
  try {
    const { transactionDisplayId } = await policyService.cancelPolicy(policyId, input.data, session.userId, { stripe: getStripe() });
    await linkSuggestion(formData, policyId, transactionDisplayId, { effectiveDate: input.data.cancelDate, reason: input.data.reason });
    revalidatePath(`/broker/policies/${policyId}`);
    return { ok: true, data: { transactionDisplayId } };
  } catch (error) {
    return toFailure(error);
  }
}
