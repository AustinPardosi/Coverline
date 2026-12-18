import { eq } from "drizzle-orm";
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { NotFoundError } from "@/domain/errors";
import { DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { db } from "@/server/db/client";
import { customers } from "@/server/db/schema";
import type { StripeGateway } from "@/server/integrations/stripe";
import { payByTestCard } from "./paymentService";
import { addCoverage, cancelPolicy, changeLimit, correctEffectiveDate, getPolicyWorkspace, issuePolicyForCustomer } from "./policyService";

/**
 * Demo scenarios, one click each: a fresh policy for Acme Robotics in one of the SPEC's golden states. Each starts
 * from the debrief scenario (GL from Jan 1 2027 and Cyber from Mar 1, both paid by server-confirmed Stripe test cards)
 * and adds at most one more real action, so every number comes from the engine. The seed uses "paid".
 */
export const SCENARIOS = {
  paid: { title: "Paid in full", detail: "GL from Jan 1 and Cyber from Mar 1, both paid. Balance $0.00." },
  correction_due: { title: "Correction, $35.00 due", detail: "Cyber corrected Mar 1 → Feb 22: −$1,530.00, +$1,565.00." },
  correction_credit: { title: "Correction, $35.00 credit", detail: "Cyber corrected Mar 1 → Mar 8: −$1,530.00, +$1,495.00. Ready for Refund credit." },
  limits: { title: "Limits raised, $920.00 due", detail: "GL $2M/$4M from Jul 1: −$3,650.00, +$1,810.00, +$2,760.00." },
  cancelled: { title: "Cancelled Jul 1, refunded", detail: "GL −$1,840.00, Cyber −$920.00, $2,760.00 refunded through Stripe." },
  disputed: { title: "Card payment disputed, $1,530.00 due", detail: "The Cyber payment is disputed as fraudulent (Stripe's dispute test card). Submit evidence or accept it." },
} as const;
export type Scenario = keyof typeof SCENARIOS;

/** Documents are stored; no email is sent (the Mailtrap free plan has 50 a month). */
export async function createScenarioPolicy(actorUserId: string, deps: { stripe: StripeGateway }, scenario: Scenario = "paid") {
  const [acme] = await db.select({ id: customers.id }).from(customers).where(eq(customers.email, DEMO_POLICYHOLDER_EMAIL));
  if (!acme) throw new NotFoundError("Acme Robotics Inc.");
  const pay = (paymentMethod?: "pm_card_createDispute") => payByTestCard({ policyId, customerId: acme.id }, deps, paymentMethod);
  const quiet = { email: false as const };

  const { policyId } = await issuePolicyForCustomer(acme.id, { termStartDate: "2027-01-01", includeCyber: false, annualRevenueCents: DEMO_REVENUE_CENTS, expectedNetCents: 365000 }, actorUserId, { ...deps, ...quiet });
  await pay();
  await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, actorUserId, quiet);
  await pay(scenario === "disputed" ? "pm_card_createDispute" : undefined);

  const correct = async (newEffectiveDate: string, expectedNetCents: number, reason: string) => {
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate, reason, expectedNetCents }, actorUserId, quiet);
  };
  if (scenario === "correction_due") await correct("2027-02-22", 3500, "Signed application says Cyber started Feb 22");
  if (scenario === "correction_credit") await correct("2027-03-08", -3500, "Signed application says Cyber started Mar 8");
  if (scenario === "limits") {
    await changeLimit(policyId, { limit: "2M/4M", effectiveDate: "2027-07-01", reason: "Customer's new contract requires $2M per occurrence", expectedNetCents: 92000 }, actorUserId, quiet);
  }
  if (scenario === "cancelled") {
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Customer closed the business", expectedNetCents: -276000, expectedRefundCents: 276000 }, actorUserId, { ...deps, ...quiet });
  }
  return { policyId };
}
