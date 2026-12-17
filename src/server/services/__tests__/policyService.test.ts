// Service seam: real Postgres (the Neon test branch), fake Stripe. Expected numbers from SPEC.
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { EmailTakenError, InvalidDateError, PolicyChangedError } from "@/domain/errors";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { listIntegrationEvents } from "@/server/services/eventService";
import { getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { authenticate } from "@/server/services/userService";

/** Stripe's customers.create, recorded. Fails every call when `down`. */
function fakeStripe({ down = false } = {}) {
  const calls: { params: unknown; options: unknown }[] = [];
  return {
    calls,
    customers: {
      async create(params: unknown, options: unknown) {
        calls.push({ params, options });
        if (down) throw new Error("Stripe is unreachable");
        return { id: `cus_test_${calls.length}` };
      },
    },
  };
}

const newco = (overrides: { email?: string; includeCyber?: boolean; termStartDate?: string; expectedNetCents?: number } = {}) => ({
  customer: { legalName: "Newco Robotics Inc.", email: overrides.email ?? "founder@newco.test", city: "Oakland", state: "CA" },
  termStartDate: overrides.termStartDate ?? "2027-01-01",
  includeCyber: overrides.includeCyber ?? true,
  expectedNetCents: overrides.expectedNetCents ?? 547500,
});

let brokerId: string;

beforeEach(async () => {
  await truncateAll(db);
  const [broker] = await db
    .insert(users)
    .values({ email: "broker@coverline.test", passwordHash: await hash(DEMO_PASSWORD, 4), role: "broker", name: "Jordan Lee" })
    .returning();
  brokerId = broker.id;
});

describe("issuePolicy (T1)", () => {
  it("issues GL + Cyber from Jan 1 2027: CVL-2027-000001-T1 charges 365000 + 182500", async () => {
    const stripe = fakeStripe();
    const { policyId } = await issuePolicy(newco(), brokerId, { stripe });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.policy).toMatchObject({
      policyNumber: "CVL-2027-000001",
      status: "active",
      termStart: "2027-01-01",
      termEnd: "2028-01-01",
      termDays: 365,
    });
    expect(ws.customer).toMatchObject({ displayId: "CUS-000001", legalName: "Newco Robotics Inc.", email: "founder@newco.test" });
    expect(ws.balanceCents).toBe(547500);
    expect(ws.premiumCents).toBe(547500);

    expect(ws.coverages.map((c) => [c.code, c.annualPremiumCents, c.effectiveDate, c.endDate, c.createdBy, c.supersededBy])).toEqual([
      ["GL", 365000, "2027-01-01", "2028-01-01", "CVL-2027-000001-T1", null],
      ["CYBER", 182500, "2027-01-01", "2028-01-01", "CVL-2027-000001-T1", null],
    ]);
    expect(ws.timeline).toMatchObject([
      { displayId: "CVL-2027-000001-T1", type: "new_business", effectiveDate: "2027-01-01", actorName: "Jordan Lee", netCents: 547500 },
    ]);
    expect(ws.statement.map((r) => [r.displayId, r.type, r.amountCents, r.balanceCents, r.transactionDisplayId])).toEqual([
      ["L-000001", "premium_charge", 365000, 365000, "CVL-2027-000001-T1"],
      ["L-000002", "premium_charge", 182500, 547500, "CVL-2027-000001-T1"],
    ]);
    expect(ws.statement[0]).toMatchObject({
      description: "General Liability premium, Jan 1 2027 to Jan 1 2028 (365 days)",
      calc: { annualPremiumCents: 365000, coveredDays: 365, termDays: 365, from: "2027-01-01", to: "2028-01-01" },
    });
  });

  it("the policy number takes the term start's year", async () => {
    const { policyId } = await issuePolicy(newco({ termStartDate: "2028-03-15", includeCyber: false, expectedNetCents: 365000 }), brokerId, {
      stripe: fakeStripe(),
    });
    expect((await getPolicyWorkspace(policyId))!.policy).toMatchObject({ policyNumber: "CVL-2028-000001", termEnd: "2029-03-15", termDays: 365 });
  });

  it("creates the policyholder login: the customer's email, lower-cased, with the demo password", async () => {
    const { policyId } = await issuePolicy(newco({ email: "Founder@Newco.TEST" }), brokerId, { stripe: fakeStripe() });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(await authenticate("founder@newco.test", DEMO_PASSWORD)).toMatchObject({
      role: "policyholder",
      customerId: ws.customer.id,
      name: "Newco Robotics Inc.",
    });
  });

  it("after commit, creates the Stripe Customer once, stores its ID and logs the call", async () => {
    const stripe = fakeStripe();
    const { policyId } = await issuePolicy(newco(), brokerId, { stripe });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(stripe.calls).toEqual([
      {
        params: { name: "Newco Robotics Inc.", email: "founder@newco.test", metadata: { customer_id: "CUS-000001" } },
        options: { idempotencyKey: `CUS-000001:create:${ws.customer.id}` },
      },
    ]);
    expect(ws.customer.stripeCustomerId).toBe("cus_test_1");
    expect(await listIntegrationEvents()).toMatchObject([
      { provider: "stripe", direction: "outbound", type: "POST /v1/customers", externalId: "cus_test_1", outcome: "processed" },
    ]);
  });

  it("still issues when Stripe is down: no Stripe ID, the failed call is logged", async () => {
    const { policyId } = await issuePolicy(newco(), brokerId, { stripe: fakeStripe({ down: true }) });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.balanceCents).toBe(547500);
    expect(ws.customer.stripeCustomerId).toBeNull();
    expect(await listIntegrationEvents()).toMatchObject([
      { provider: "stripe", direction: "outbound", type: "POST /v1/customers", outcome: "error", error: "Stripe is unreachable" },
    ]);
  });

  it("refuses an email that already has a login", async () => {
    await issuePolicy(newco(), brokerId, { stripe: fakeStripe() });
    const again = issuePolicy(newco({ email: "FOUNDER@newco.test" }), brokerId, { stripe: fakeStripe() });

    await expect(again).rejects.toThrow(EmailTakenError);
    await expect(again).rejects.toThrow("That email already has a login; use another email");
  });

  it("refuses when the premium the broker saw differs, and writes nothing", async () => {
    const stripe = fakeStripe();
    await expect(issuePolicy(newco({ expectedNetCents: 365000 }), brokerId, { stripe })).rejects.toThrow(PolicyChangedError);

    expect(await authenticate("founder@newco.test", DEMO_PASSWORD)).toBeNull();
    expect(stripe.calls).toEqual([]);
  });

  it("refuses a date that does not exist, and writes nothing", async () => {
    await expect(issuePolicy(newco({ termStartDate: "2027-02-30" }), brokerId, { stripe: fakeStripe() })).rejects.toThrow(InvalidDateError);
    expect(await authenticate("founder@newco.test", DEMO_PASSWORD)).toBeNull();
  });
});

describe("getPolicyWorkspace", () => {
  it("is null for a policy that does not exist", async () => {
    expect(await getPolicyWorkspace("00000000-0000-0000-0000-000000000000")).toBeNull();
  });
});
