import { eq } from "drizzle-orm";
import { planIssue } from "@/domain/engine";
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { NotFoundError } from "@/domain/errors";
import type { IsoDate } from "@/domain/types";
import { DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { db } from "@/server/db/client";
import { customers, policies, users } from "@/server/db/schema";
import type { StripeGateway } from "@/server/integrations/stripe";
import { payByTestCard, type TestCard } from "./paymentService";
import {
  addCoverage,
  cancelPolicy,
  changeLimit,
  correctEffectiveDate,
  getPolicyWorkspace,
  issuePolicy,
  issuePolicyForCustomer,
  previewAddCoverage,
  previewCancellation,
  previewCorrection,
  previewLimitChange,
} from "./policyService";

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

  const { policyId } = await issuePolicyForCustomer(acme.id, { termStartDate: "2027-01-01", includeCyber: false, annualRevenueCents: DEMO_REVENUE_CENTS, expectedNetCents: 365000 }, actorUserId, { ...deps, ...quiet });
  await payByCard(policyId, deps);
  await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, actorUserId, quiet);
  await payByCard(policyId, deps, scenario === "disputed" ? "pm_card_createDispute" : "pm_card_visa");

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

type Deps = { stripe: StripeGateway };
type BookCustomer = {
  customer: { legalName: string; email: string; addressLine1: string; city: string; state: string; postalCode: string; industry: string };
  annualRevenueCents: number;
  termStart: IsoDate;
  includeCyber: boolean;
  afterIssue: (policyId: string, actorUserId: string, deps: Deps) => Promise<unknown>; // through the broker's own services
};

const quiet = { email: false as const };
const payByCard = async (policyId: string, deps: Deps, paymentMethod?: TestCard) => {
  const [{ customerId }] = await db.select({ customerId: policies.customerId }).from(policies).where(eq(policies.id, policyId));
  return payByTestCard({ policyId, customerId }, deps, paymentMethod);
};

/** Six customers beside Acme Robotics, each policy left in a different state for the policy list, the reports and the video. */
export const DEMO_BOOK: BookCustomer[] = [
  {
    customer: { legalName: "Bluewater Freight LLC", email: "ops@bluewaterfreight.test", addressLine1: "2100 Embarcadero", city: "Oakland", state: "CA", postalCode: "94606", industry: "Logistics" },
    annualRevenueCents: 10_000_000 * 100,
    termStart: "2027-01-01",
    includeCyber: true,
    afterIssue: async (policyId, actor, deps) => {
      await payByCard(policyId, deps);
      const input = { limit: "2M/4M" as const, effectiveDate: "2027-04-01" };
      const { netCents } = await previewLimitChange(policyId, input);
      await changeLimit(policyId, { ...input, reason: "New shipping contract requires $2M per occurrence", expectedNetCents: netCents }, actor, quiet);
    },
  },
  {
    customer: { legalName: "Harbor & Pine Coffee Co.", email: "hello@harborandpine.test", addressLine1: "815 SE Hawthorne Blvd", city: "Portland", state: "OR", postalCode: "97214", industry: "Coffee shop" },
    annualRevenueCents: 300_000 * 100,
    termStart: "2027-02-01",
    includeCyber: false,
    afterIssue: async () => {}, // the minimum premium, not paid yet
  },
  {
    customer: { legalName: "Kestrel Health Analytics Inc.", email: "finance@kestrelhealth.test", addressLine1: "40 Thomson Pl", city: "Boston", state: "MA", postalCode: "02210", industry: "Healthcare software" },
    annualRevenueCents: 6_000_000 * 100,
    termStart: "2027-01-01",
    includeCyber: true,
    afterIssue: (policyId, _actor, deps) => payByCard(policyId, deps),
  },
  {
    customer: { legalName: "Quill & Ledger Accounting LLP", email: "office@quillandledger.test", addressLine1: "220 W Huron St", city: "Chicago", state: "IL", postalCode: "60654", industry: "Accounting" },
    annualRevenueCents: 1_800_000 * 100,
    termStart: "2027-01-15",
    includeCyber: true,
    afterIssue: async (policyId, actor, deps) => {
      await payByCard(policyId, deps);
      const input = { cancelDate: "2027-06-15", basis: "short_rate" as const };
      const { netCents, refundCents } = await previewCancellation(policyId, input);
      await cancelPolicy(policyId, { ...input, reason: "The partners are merging into a larger firm", expectedNetCents: netCents, expectedRefundCents: refundCents ?? 0 }, actor, { ...deps, ...quiet });
    },
  },
  {
    customer: { legalName: "Redwood Ridge Solar Inc.", email: "admin@redwoodridgesolar.test", addressLine1: "1501 K St", city: "Sacramento", state: "CA", postalCode: "95814", industry: "Solar installation" },
    annualRevenueCents: 4_200_000 * 100,
    termStart: "2027-01-01",
    includeCyber: false,
    afterIssue: async (policyId, actor, deps) => {
      await payByCard(policyId, deps);
      const add = { code: "CYBER" as const, effectiveDate: "2027-03-01" };
      await addCoverage(policyId, { ...add, reason: "Customer started taking online payments", expectedNetCents: (await previewAddCoverage(policyId, add)).netCents }, actor, quiet);
      await payByCard(policyId, deps);
      const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
      const fix = { coverageId: cyber.id, newEffectiveDate: "2027-03-08" };
      await correctEffectiveDate(policyId, { ...fix, reason: "Signed application says Cyber started Mar 8", expectedNetCents: (await previewCorrection(policyId, fix)).netCents }, actor, quiet);
    },
  },
  {
    customer: { legalName: "Kite Hill Drone Works Inc.", email: "accounts@kitehilldrones.test", addressLine1: "3005 S Lamar Blvd", city: "Austin", state: "TX", postalCode: "78704", industry: "Drone manufacturing" },
    annualRevenueCents: 3_000_000 * 100,
    termStart: "2027-02-01",
    includeCyber: true,
    afterIssue: (policyId, _actor, deps) => payByCard(policyId, deps, "pm_card_createDispute"), // Stripe disputes it at once
  },
];

/**
 * The demo book, through the same services as the broker's buttons, each amount confirmed from its own preview, and no
 * email. A customer whose email is taken is skipped (policyId null), so it can run on a database that already has it.
 */
export async function createDemoBook(actorUserId: string, deps: Deps) {
  const book: { legalName: string; policyId: string | null }[] = [];
  for (const { customer, annualRevenueCents, termStart, includeCyber, afterIssue } of DEMO_BOOK) {
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.email, customer.email));
    if (taken) {
      book.push({ legalName: customer.legalName, policyId: null });
      continue;
    }
    const { netCents } = planIssue({ termStart, includeCyber, annualRevenueCents });
    const { policyId } = await issuePolicy({ customer, termStartDate: termStart, includeCyber, annualRevenueCents, expectedNetCents: netCents }, actorUserId, { ...deps, ...quiet });
    await afterIssue(policyId, actorUserId, deps);
    book.push({ legalName: customer.legalName, policyId });
  }
  return book;
}

