// Service seam: real Postgres (the Neon test branch), fake Stripe. Expected numbers from SPEC.
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { EmailTakenError, InvalidCoverageError, InvalidDateError, NotFoundError, PolicyChangedError, PolicyNotActiveError, SameDateError } from "@/domain/errors";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { eq } from "drizzle-orm";
import { policies, users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { handleStripeEvent, listIntegrationEvents } from "@/server/services/eventService";
import { startCardPayment } from "@/server/services/paymentService";
import { addCoverage, correctEffectiveDate, getPolicyWorkspace, issuePolicy, previewAddCoverage, previewCorrection } from "@/server/services/policyService";
import { authenticate } from "@/server/services/userService";
import { fakeStripe, stripeEvent } from "@/server/test/fakeStripe";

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
        method: "customers.create",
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

describe("add coverage (T2)", () => {
  let policyId: string;
  const cyberFromMar1 = { code: "CYBER" as const, effectiveDate: "2027-03-01" };
  const confirm = (overrides: { effectiveDate?: string; expectedNetCents?: number } = {}) =>
    addCoverage(policyId, { ...cyberFromMar1, reason: "Customer asked for Cyber", expectedNetCents: 153000, ...overrides }, brokerId);

  beforeEach(async () => {
    ({ policyId } = await issuePolicy(newco({ includeCyber: false, expectedNetCents: 365000 }), brokerId, { stripe: fakeStripe() }));
  });

  it("Preview shows the line, its formula, the net change and the new balance, and writes nothing", async () => {
    const preview = await previewAddCoverage(policyId, cyberFromMar1);

    expect(preview).toMatchObject({
      lines: [
        {
          type: "premium_charge",
          amountCents: 153000,
          effectiveDate: "2027-03-01",
          calc: { annualPremiumCents: 182500, coveredDays: 306, termDays: 365, from: "2027-03-01", to: "2028-01-01" },
          description: "Cyber Liability premium, Mar 1 2027 to Jan 1 2028 (306 days)",
        },
      ],
      netCents: 153000,
      balanceCents: 365000,
      newBalanceCents: 518000,
    });
    const ws = (await getPolicyWorkspace(policyId))!;
    expect([ws.timeline.length, ws.statement.length, ws.coverages.length]).toEqual([1, 1, 1]);
  });

  it("Confirm posts T2: Cyber from Mar 1 2027 charges +153000 (306 of 365 days)", async () => {
    expect(await confirm()).toEqual({ transactionDisplayId: "CVL-2027-000001-T2" });

    const ws = (await getPolicyWorkspace(policyId))!;
    expect(ws.timeline.at(-1)).toMatchObject({
      displayId: "CVL-2027-000001-T2",
      seq: 2,
      type: "add_coverage",
      effectiveDate: "2027-03-01",
      reason: "Customer asked for Cyber",
      actorName: "Jordan Lee",
      netCents: 153000,
    });
    expect(ws.statement.at(-1)).toMatchObject({ type: "premium_charge", amountCents: 153000, balanceCents: 518000, transactionDisplayId: "CVL-2027-000001-T2" });
    expect(ws.coverages.map((c) => [c.code, c.effectiveDate, c.createdBy])).toEqual([
      ["GL", "2027-01-01", "CVL-2027-000001-T1"],
      ["CYBER", "2027-03-01", "CVL-2027-000001-T2"],
    ]);
    expect([ws.balanceCents, ws.premiumCents]).toEqual([518000, 518000]);
  });

  it("Confirm re-plans under the lock and refuses when the net differs from the preview, writing nothing", async () => {
    await expect(confirm({ expectedNetCents: 150000 })).rejects.toThrow(PolicyChangedError);
    const ws = (await getPolicyWorkspace(policyId))!;
    expect([ws.timeline.length, ws.statement.length]).toEqual([1, 1]);
  });

  it("refuses a coverage that is already live, and a date outside the term, in plain words", async () => {
    await expect(confirm({ effectiveDate: "2028-01-01" })).rejects.toThrow(InvalidDateError);
    await expect(previewAddCoverage(policyId, { code: "GL", effectiveDate: "2027-03-01" })).rejects.toThrow(InvalidCoverageError);
    await confirm();
    await expect(previewAddCoverage(policyId, cyberFromMar1)).rejects.toThrow(new InvalidCoverageError("Cyber Liability is already on this policy."));
    expect((await getPolicyWorkspace(policyId))!.timeline).toHaveLength(2);
  });

  it("refuses a policy that does not exist", async () => {
    await expect(previewAddCoverage("00000000-0000-0000-0000-000000000000", cyberFromMar1)).rejects.toThrow(NotFoundError);
  });
});

describe("correct the effective date (T3): the debrief scenario", () => {
  let policyId: string;
  const workspace = async () => (await getPolicyWorkspace(policyId))!;
  const liveCyber = async () => (await workspace()).coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
  const correct = async (newEffectiveDate: string, expectedNetCents: number) =>
    correctEffectiveDate(policyId, { coverageId: (await liveCyber()).id, newEffectiveDate, reason: "Broker keyed the wrong date", expectedNetCents }, brokerId);

  /** The policyholder pays the whole amount due by card (fake Stripe, real webhook pipeline). */
  async function payInFull() {
    const stripe = fakeStripe();
    const { paymentId } = await startCardPayment({ policyId, customerId: (await workspace()).customer.id }, { stripe, appUrl: "https://coverline.test" });
    const intent = stripe.pay([...stripe.sessions.keys()][0]);
    await handleStripeEvent(stripeEvent(`evt_${paymentId}`, "payment_intent.succeeded", intent.id), { stripe });
  }

  // GL from Jan 1 2027 (T1), Cyber added from Mar 1 (T2), everything paid: balance 0.
  beforeEach(async () => {
    ({ policyId } = await issuePolicy(newco({ includeCyber: false, expectedNetCents: 365000 }), brokerId, { stripe: fakeStripe() }));
    await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, brokerId);
    await payInFull();
  });

  it("Preview of Feb 22 shows the old charge reversed, the new charge and +$35.00, and writes nothing", async () => {
    const preview = await previewCorrection(policyId, { coverageId: (await liveCyber()).id, newEffectiveDate: "2027-02-22" });

    expect(preview).toMatchObject({
      lines: [
        { type: "premium_reversal", amountCents: -153000, description: "Reversal of L-000002: Cyber Liability premium, Mar 1 2027 to Jan 1 2028 (306 days)" },
        { type: "premium_charge", amountCents: 156500, effectiveDate: "2027-02-22", calc: { coveredDays: 313, termDays: 365 } },
      ],
      netCents: 3500,
      balanceCents: 0,
      newBalanceCents: 3500,
    });
    expect((await workspace()).timeline).toHaveLength(2);
  });

  it("Confirm of Feb 22 posts T3: -$1,530.00 and +$1,565.00, $35.00 due; the old charge and coverage show as replaced", async () => {
    expect(await correct("2027-02-22", 3500)).toEqual({ transactionDisplayId: "CVL-2027-000001-T3" });

    const ws = await workspace();
    expect(ws.timeline.at(-1)).toMatchObject({
      displayId: "CVL-2027-000001-T3",
      type: "correct_effective_date",
      effectiveDate: "2027-02-22",
      reason: "Broker keyed the wrong date",
      correctsDisplayId: "CVL-2027-000001-T2",
      netCents: 3500,
    });
    expect(ws.statement.slice(-2).map((l) => [l.displayId, l.type, l.amountCents, l.balanceCents])).toEqual([
      ["L-000004", "premium_reversal", -153000, -153000],
      ["L-000005", "premium_charge", 156500, 3500],
    ]);
    expect(ws.statement.find((l) => l.displayId === "L-000002")!.reversedByDisplayId).toBe("L-000004");
    expect(ws.coverages.map((c) => [c.code, c.effectiveDate, c.supersededBy])).toEqual([
      ["GL", "2027-01-01", null],
      ["CYBER", "2027-03-01", "CVL-2027-000001-T3"],
      ["CYBER", "2027-02-22", null],
    ]);
    expect([ws.balanceCents, ws.payableNowCents]).toEqual([3500, 3500]);
  });

  it("Mar 8 leaves a $35.00 credit on the policy; nothing is refunded automatically", async () => {
    await correct("2027-03-08", -3500);

    const ws = await workspace();
    expect(ws.statement.at(-1)).toMatchObject({ amountCents: 149500, calc: { coveredDays: 299 } });
    expect([ws.balanceCents, ws.payableNowCents]).toEqual([-3500, 0]);
    expect(ws.payments.map((p) => p.status)).toEqual(["succeeded"]);
  });

  it("a second correction reverses the first correction's charge: Feb 22 then Feb 15 is -$1,565.00, +$1,600.00", async () => {
    await correct("2027-02-22", 3500);
    expect(await correct("2027-02-15", 3500)).toEqual({ transactionDisplayId: "CVL-2027-000001-T4" });

    const ws = await workspace();
    expect(ws.statement.slice(-2).map((l) => [l.type, l.amountCents])).toEqual([
      ["premium_reversal", -156500],
      ["premium_charge", 160000],
    ]);
    expect(ws.statement.find((l) => l.displayId === "L-000005")!.reversedByDisplayId).toBe("L-000006");
    expect(ws.timeline.at(-1)!.correctsDisplayId).toBe("CVL-2027-000001-T3");
    expect(ws.balanceCents).toBe(7000);
  });

  it("refuses the same date, a date outside the term, General Liability, a changed net and a cancelled policy, writing nothing", async () => {
    const gl = (await workspace()).coverages.find((c) => c.code === "GL")!;
    await expect(correct("2027-03-01", 0)).rejects.toThrow(new SameDateError("Cyber Liability already starts on Mar 1 2027."));
    await expect(correct("2026-12-31", 0)).rejects.toThrow(InvalidDateError);
    await expect(previewCorrection(policyId, { coverageId: gl.id, newEffectiveDate: "2027-02-01" })).rejects.toThrow(InvalidCoverageError);
    await expect(correct("2027-02-22", 9999)).rejects.toThrow(PolicyChangedError);
    await db.update(policies).set({ status: "cancelled" }).where(eq(policies.id, policyId));
    await expect(correct("2027-02-22", 3500)).rejects.toThrow(PolicyNotActiveError);
    expect((await workspace()).timeline).toHaveLength(2);
  });
});
