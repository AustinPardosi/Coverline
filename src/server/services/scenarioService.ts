import { eq } from "drizzle-orm";
import { NotFoundError } from "@/domain/errors";
import { DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { db } from "@/server/db/client";
import { customers } from "@/server/db/schema";
import type { StripeGateway } from "@/server/integrations/stripe";
import { payByTestCard } from "./paymentService";
import { addCoverage, issuePolicyForCustomer } from "./policyService";

/**
 * "New scenario policy" and the seed: a fresh copy of the debrief scenario for Acme Robotics Inc. GL from
 * Jan 1 2027 (T1) paid in full, then Cyber from Mar 1 (T2) paid in full, by server-confirmed Stripe test
 * cards, at the real time. Documents are stored; no email is sent (the Mailtrap free plan has 50 a month).
 */
export async function createScenarioPolicy(actorUserId: string, deps: { stripe: StripeGateway }) {
  const [acme] = await db.select({ id: customers.id }).from(customers).where(eq(customers.email, DEMO_POLICYHOLDER_EMAIL));
  if (!acme) throw new NotFoundError("Acme Robotics Inc.");
  const pay = () => payByTestCard({ policyId, customerId: acme.id }, deps);

  const { policyId } = await issuePolicyForCustomer(acme.id, { termStartDate: "2027-01-01", includeCyber: false, expectedNetCents: 365000 }, actorUserId, { ...deps, email: false });
  await pay();
  await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, actorUserId, { email: false });
  await pay();
  return { policyId };
}
