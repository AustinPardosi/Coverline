// Service seam: real Postgres (the Neon test branch), fake Stripe. Expected numbers from SPEC.
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { AlreadyRenewedError, EmailTakenError, InvalidCoverageError, InvalidDateError, NotFoundError, PendingPaymentError, PolicyChangedError, PolicyNotActiveError, PolicyNotCancelledError, SameDateError } from "@/domain/errors";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { eq } from "drizzle-orm";
import { ledgerEntries, policies, users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { handleStripeEvent, listIntegrationEvents } from "@/server/services/eventService";
import { applyPaymentIntent, startBankPayment, startCardPayment } from "@/server/services/paymentService";
import { addCoverage, cancelPolicy, changeLimit, correctEffectiveDate, getPolicyWorkspace, issuePolicy, listPolicies, previewAddCoverage, previewCancellation, previewCorrection, previewLimitChange, previewReinstatement, previewRemoveCoverage, previewRenewal, reinstatePolicy, removeCoverage, renewPolicy } from "@/server/services/policyService";
import { authenticate } from "@/server/services/userService";
import { resendEmail } from "@/server/services/emailService";
import { fakeMailer } from "@/server/test/fakeMailer";
import { fakeStripe, stripeEvent } from "@/server/test/fakeStripe";
import { pdfText } from "@/server/test/pdfText";
import { traceStatement } from "@/server/services/traceService";
import { statementAsRecorded } from "@/server/services/statementService";

const newco = (overrides: { email?: string; includeCyber?: boolean; termStartDate?: string; annualRevenueCents?: number; expectedNetCents?: number } = {}) => ({
  customer: { legalName: "Newco Robotics Inc.", email: overrides.email ?? "founder@newco.test", city: "Oakland", state: "CA" },
  termStartDate: overrides.termStartDate ?? "2027-01-01",
  includeCyber: overrides.includeCyber ?? true,
  annualRevenueCents: overrides.annualRevenueCents ?? DEMO_REVENUE_CENTS,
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

/** The debrief scenario: GL from Jan 1 2027 (T1), Cyber added from Mar 1 (T2), paid in full by card (PAY-000001, $5,180.00). */
async function debriefScenario(stripe = fakeStripe()) {
  const { policyId } = await issuePolicy(newco({ includeCyber: false, expectedNetCents: 365000 }), brokerId, { stripe });
  await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, brokerId);
  const customerId = (await getPolicyWorkspace(policyId))!.customer.id;
  const { paymentId } = await startCardPayment({ policyId, customerId }, { stripe, appUrl: "https://coverline.test" });
  const intent = stripe.pay([...stripe.sessions.keys()].at(-1)!);
  await handleStripeEvent(stripeEvent(`evt_${paymentId}`, "payment_intent.succeeded", intent.id), { stripe });
  return policyId;
}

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

  it("rates on the insured's revenue: $10,000,000 charges GL $14,600.00 and Cyber $7,300.00, and the renewal keeps that revenue", async () => {
    const { policyId } = await issuePolicy(newco({ annualRevenueCents: 1_000_000_000, expectedNetCents: 2_190_000 }), brokerId, { stripe: fakeStripe() });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.policy.annualRevenueCents).toBe(1_000_000_000);
    expect(ws.coverages.map((c) => [c.code, c.annualPremiumCents])).toEqual([
      ["GL", 1_460_000],
      ["CYBER", 730_000],
    ]);
    expect((await previewRenewal(policyId)).lines.map((l) => l.calc.annualPremiumCents)).toEqual([1_460_000, 730_000]);
  });

  it("the policy number takes the term start's year", async () => {
    const { policyId } = await issuePolicy(newco({ termStartDate: "2028-03-15", annualRevenueCents: DEMO_REVENUE_CENTS, includeCyber: false, expectedNetCents: 365000 }), brokerId, {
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

  beforeEach(async () => {
    policyId = await debriefScenario(); // balance 0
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

  it("an email that breaks after commit leaves the correction saved and the email failed, ready for Resend", async () => {
    const mailer = fakeMailer();
    const breaking = {
      ...mailer,
      get sandboxId(): string {
        throw new Error("Mailer misconfigured"); // fails outside the send itself
      },
    };
    const input = { coverageId: (await liveCyber()).id, newEffectiveDate: "2027-02-22", reason: "Broker keyed the wrong date", expectedNetCents: 3500 };

    expect(await correctEffectiveDate(policyId, input, brokerId, { mailer: breaking })).toEqual({ transactionDisplayId: "CVL-2027-000001-T3" });
    const email = (await workspace()).documents.at(-1)!.email!;
    expect(email).toMatchObject({ status: "failed", error: "Mailer misconfigured" });
    expect(await resendEmail(email.id, { mailer })).toMatchObject({ status: "sent" });
  });

  it("a stale dialog (a second broker confirming the same correction) is asked to preview again, and nothing posts", async () => {
    const stale = (await liveCyber()).id; // both brokers opened the dialog on the Mar 1 coverage
    await correct("2027-02-22", 3500); // the first one confirms
    const lines = (await workspace()).statement.length;

    const second = { coverageId: stale, newEffectiveDate: "2027-02-22", reason: "Broker keyed the wrong date" };
    await expect(correctEffectiveDate(policyId, { ...second, expectedNetCents: 3500 }, brokerId)).rejects.toThrow(new PolicyChangedError());
    await expect(previewCorrection(policyId, second)).rejects.toThrow(new PolicyChangedError());
    expect((await workspace()).statement).toHaveLength(lines);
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

describe("statement as recorded after a transaction (the debrief scenario, then Cyber corrected to Feb 22)", () => {
  let policyId: string;
  const lines = (view: NonNullable<ReturnType<typeof statementAsRecorded>>) =>
    view.statement.map((l) => [l.displayId, l.amountCents, l.balanceCents, l.reversedByDisplayId]);

  beforeEach(async () => {
    policyId = await debriefScenario(); // T1, T2, then PAY-000001 posts L-000003
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: "Signed application says Feb 22", expectedNetCents: 3500 }, brokerId);
  });

  it("after T2 shows the Mar 1 Cyber charge live, with $5,180.00 due: the payment and the correction were recorded later", async () => {
    const ws = (await getPolicyWorkspace(policyId))!;

    const view = statementAsRecorded(ws, "CVL-2027-000001-T2")!;

    expect(view.transaction).toMatchObject({ displayId: "CVL-2027-000001-T2", type: "add_coverage" });
    expect(lines(view)).toEqual([
      ["L-000001", 365000, 365000, null],
      ["L-000002", 153000, 518000, null], // reversed by L-000004 today, but not yet then
    ]);
    expect(view.laterLines).toBe(3);
  });

  it("after T1 shows only the GL charge; after T3 shows every line, the Mar 1 charge reversed, $35.00 due", async () => {
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(lines(statementAsRecorded(ws, "CVL-2027-000001-T1")!)).toEqual([["L-000001", 365000, 365000, null]]);
    expect(lines(statementAsRecorded(ws, "CVL-2027-000001-T3")!)).toEqual([
      ["L-000001", 365000, 365000, null],
      ["L-000002", 153000, 518000, "L-000004"],
      ["L-000003", -518000, 0, null],
      ["L-000004", -153000, -153000, null],
      ["L-000005", 156500, 3500, null],
    ]);
    expect(statementAsRecorded(ws, "CVL-2027-000001-T3")!.laterLines).toBe(0);
  });

  it("a transaction that is not on this policy gives nothing", async () => {
    expect(statementAsRecorded((await getPolicyWorkspace(policyId))!, "CVL-2027-000009-T1")).toBeNull();
  });
});

describe("renew: the debrief scenario, fully paid, into its next term", () => {
  let policyId: string;
  const renew = (expectedNetCents: number, deps = {}) => renewPolicy(policyId, { reason: "Annual renewal", expectedNetCents }, brokerId, deps);

  beforeEach(async () => {
    policyId = await debriefScenario();
  });

  it("Preview shows GL $3,650.00 and Cyber $1,825.00 for Jan 1 2028 to Jan 1 2029 (366 days), $5,475.00 due on the new policy, and writes nothing", async () => {
    expect(await previewRenewal(policyId)).toMatchObject({
      lines: [
        { type: "premium_charge", amountCents: 365000, calc: { coveredDays: 366, termDays: 366, from: "2028-01-01", to: "2029-01-01" } },
        { type: "premium_charge", amountCents: 182500 },
      ],
      netCents: 547500,
      balanceCents: 0,
      newBalanceCents: 547500,
    });
    expect((await listPolicies()).rows).toHaveLength(1);
  });

  it("Confirm issues CVL-2028-000002 for the same customer, T1 a renewal, linked both ways, and emails its declarations", async () => {
    const mailer = fakeMailer();
    await expect(renew(547000)).rejects.toThrow(PolicyChangedError); // a stale net takes no policy number

    const renewed = await renew(547500, { mailer });

    expect(renewed.policyNumber).toBe("CVL-2028-000002");
    const ws = (await getPolicyWorkspace(renewed.policyId))!;
    expect(ws.policy).toMatchObject({ status: "active", termStart: "2028-01-01", termEnd: "2029-01-01", termDays: 366, renewalOf: { id: policyId, policyNumber: "CVL-2027-000001" }, renewedAs: null });
    expect(ws.customer.legalName).toBe("Newco Robotics Inc.");
    expect(ws.timeline.map((t) => [t.displayId, t.type, t.effectiveDate, t.reason, t.netCents])).toEqual([["CVL-2028-000002-T1", "renewal", "2028-01-01", "Annual renewal", 547500]]);
    expect(ws.balanceCents).toBe(547500);
    expect((await getPolicyWorkspace(policyId))!.policy.renewedAs).toEqual({ id: renewed.policyId, policyNumber: "CVL-2028-000002" });
    expect(mailer.sent.at(-1)!.subject).toBe("Your policy was renewed as CVL-2028-000002 [CVL-2028-000002-T1]");
    expect(await pdfText(mailer.sent.at(-1)!.attachments[0].content as Buffer)).toContain("Renewal of CVL-2027-000001");
  });

  it("refuses a second renewal", async () => {
    await renew(547500);
    await expect(renew(547500)).rejects.toThrow(new AlreadyRenewedError("CVL-2027-000001 was already renewed as CVL-2028-000002."));
  });

  it("refuses a cancelled policy", async () => {
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Closed", expectedNetCents: -276000, expectedRefundCents: 276000 }, brokerId, { stripe: fakeStripe() });
    await expect(renew(547500)).rejects.toThrow(new PolicyNotActiveError("A cancelled policy is not renewed."));
  });
});

describe("remove the Cyber add-on: the debrief scenario, fully paid", () => {
  let policyId: string;
  const workspace = async () => (await getPolicyWorkspace(policyId))!;
  const remove = (effectiveDate: string, expectedNetCents: number, deps = {}) =>
    removeCoverage(policyId, { code: "CYBER", effectiveDate, reason: "Customer no longer stores customer data", expectedNetCents }, brokerId, deps);

  beforeEach(async () => {
    policyId = await debriefScenario(); // balance 0
  });

  it("Preview from Jul 1 shows -$1,530.00 and +$610.00 for Mar 1 to Jul 1, net -$920.00, and writes nothing", async () => {
    expect(await previewRemoveCoverage(policyId, { code: "CYBER", effectiveDate: "2027-07-01" })).toMatchObject({
      lines: [
        { type: "premium_reversal", amountCents: -153000 },
        { type: "premium_charge", amountCents: 61000, calc: { coveredDays: 122, from: "2027-03-01", to: "2027-07-01" } },
      ],
      netCents: -92000,
      newBalanceCents: -92000,
    });
    expect((await workspace()).timeline).toHaveLength(2);
  });

  it("Confirm posts T3, leaves a $920.00 credit for Refund credit, Cyber ends Jul 1, and emails an endorsement that says so", async () => {
    const mailer = fakeMailer();
    expect(await remove("2027-07-01", -92000, { mailer })).toEqual({ transactionDisplayId: "CVL-2027-000001-T3" });

    const ws = await workspace();
    expect(ws.timeline.at(-1)).toMatchObject({ type: "remove_coverage", effectiveDate: "2027-07-01", netCents: -92000 });
    expect(ws.balanceCents).toBe(-92000);
    expect(ws.refundableCreditCents).toBe(92000);
    expect(ws.refunds).toEqual([]); // a credit from an endorsement waits for Refund credit
    expect(ws.coverages.filter((c) => c.code === "CYBER").map((c) => [c.effectiveDate, c.endDate, c.supersededBy])).toEqual([
      ["2027-03-01", "2028-01-01", "CVL-2027-000001-T3"],
      ["2027-03-01", "2027-07-01", null],
    ]);
    expect(mailer.sent.at(-1)!.subject).toBe("Your policy was updated [CVL-2027-000001-T3]");
    expect(await pdfText(mailer.sent.at(-1)!.attachments[0].content as Buffer)).toContain("Cyber Liability is removed from Jul 1, 2027");
  });

  it("a later cancellation leaves the removed Cyber ending Jul 1 and refunds the whole credit: GL returns 92000 more, 184000 refunded", async () => {
    await remove("2027-07-01", -92000);
    await cancelPolicy(policyId, { cancelDate: "2027-10-01", reason: "Closed", expectedNetCents: -92000, expectedRefundCents: 184000 }, brokerId, { stripe: fakeStripe() });

    const ws = await workspace();
    expect(ws.coverages.filter((c) => !c.supersededBy).map((c) => [c.code, c.effectiveDate, c.endDate])).toEqual([
      ["GL", "2027-01-01", "2027-10-01"],
      ["CYBER", "2027-03-01", "2027-07-01"],
    ]);
    expect(ws.refunds.map((r) => r.amountCents)).toEqual([184000]);
  });

  it("refuses a stale net, General Liability, a date outside the term, and a cancelled policy", async () => {
    await expect(remove("2027-07-01", -91000)).rejects.toThrow(PolicyChangedError);
    await expect(removeCoverage(policyId, { code: "GL", effectiveDate: "2027-07-01", reason: "x", expectedNetCents: 0 }, brokerId)).rejects.toThrow(InvalidCoverageError);
    await expect(remove("2028-01-01", 0)).rejects.toThrow(InvalidDateError);
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Closed", expectedNetCents: -276000, expectedRefundCents: 276000 }, brokerId, { stripe: fakeStripe() });
    await expect(remove("2027-07-01", -92000)).rejects.toThrow(PolicyNotActiveError);
  });
});

describe("change General Liability's limits: the debrief scenario, fully paid", () => {
  let policyId: string;
  const workspace = async () => (await getPolicyWorkspace(policyId))!;
  const change = (limit: "1M/2M" | "2M/4M", effectiveDate: string, expectedNetCents: number, deps = {}) =>
    changeLimit(policyId, { limit, effectiveDate, reason: "Customer signed a contract that needs $2M", expectedNetCents }, brokerId, deps);

  beforeEach(async () => {
    policyId = await debriefScenario(); // balance 0
  });

  it("Preview of $2M/$4M from Jul 1 shows -$3,650.00, +$1,810.00 and +$2,760.00, net +$920.00, and writes nothing", async () => {
    const preview = await previewLimitChange(policyId, { limit: "2M/4M", effectiveDate: "2027-07-01" });

    expect(preview).toMatchObject({
      lines: [
        { type: "premium_reversal", amountCents: -365000, description: "Reversal of L-000001: General Liability premium, Jan 1 2027 to Jan 1 2028 (365 days)" },
        { type: "premium_charge", amountCents: 181000, calc: { annualPremiumCents: 365000, coveredDays: 181 } },
        { type: "premium_charge", amountCents: 276000, calc: { annualPremiumCents: 547500, coveredDays: 184 } },
      ],
      netCents: 92000,
      newBalanceCents: 92000,
    });
    expect((await workspace()).timeline).toHaveLength(2);
  });

  it("a later cancellation ends only what was still running: $1M stays Jan 1 to Jul 1, $2M and Cyber end Oct 1", async () => {
    await change("2M/4M", "2027-07-01", 92000);
    // $2M stretch returns 276000 - 138000 (92 days), Cyber 153000 - 107000 (214 days), the finished $1M stretch nothing
    await cancelPolicy(policyId, { cancelDate: "2027-10-01", reason: "Closed", expectedNetCents: -184000, expectedRefundCents: 92000 }, brokerId, { stripe: fakeStripe() });

    const live = (await workspace()).coverages.filter((c) => !c.supersededBy).map((c) => [c.code, c.annualPremiumCents, c.effectiveDate, c.endDate]);
    expect(live).toEqual([
      ["GL", 365000, "2027-01-01", "2027-07-01"],
      ["GL", 547500, "2027-07-01", "2027-10-01"],
      ["CYBER", 182500, "2027-03-01", "2027-10-01"],
    ]);
  });

  it("Confirm posts T3 and emails an endorsement naming the new limits; GL reads as two stretches and $920.00 is due", async () => {
    const mailer = fakeMailer();
    expect(await change("2M/4M", "2027-07-01", 92000, { mailer })).toEqual({ transactionDisplayId: "CVL-2027-000001-T3" });

    const ws = await workspace();
    expect(ws.timeline.at(-1)).toMatchObject({ type: "change_limit", effectiveDate: "2027-07-01", netCents: 92000 });
    expect(ws.coverages.filter((c) => c.code === "GL").map((c) => [c.limitLabel, c.effectiveDate, c.endDate, c.supersededBy])).toEqual([
      ["$1M per occurrence, $2M aggregate", "2027-01-01", "2028-01-01", "CVL-2027-000001-T3"],
      ["$1M per occurrence, $2M aggregate", "2027-01-01", "2027-07-01", null],
      ["$2M per occurrence, $4M aggregate", "2027-07-01", "2028-01-01", null],
    ]);
    expect([ws.balanceCents, ws.premiumCents]).toEqual([92000, 610000]);
    expect(traceStatement(ws, "policyholder").slice(-2).map((t) => [t.title, t.formula])).toEqual([
      ["General Liability ($1M/$2M) premium", "$3,650.00 × 181 ÷ 365 = $1,810.00"],
      ["General Liability ($2M/$4M) premium", "$5,475.00 × 184 ÷ 365 = $2,760.00"],
    ]);
    expect(mailer.sent.at(-1)!.subject).toBe("Your policy was updated [CVL-2027-000001-T3]");
    // two live General Liability stretches still list as one coverage on the broker home
    expect((await listPolicies()).rows[0].coverageCodes).toEqual(["GL", "CYBER"]);
    const text = pdfText(mailer.sent.at(-1)!.attachments[0].content as Buffer);
    expect(text).toContain("General Liability's limits change to $2M per occurrence, $4M aggregate from Jul 1, 2027");
  });

  it("a stale dialog is asked to preview again; the same limit, a date outside the term and a cancelled policy are refused, writing nothing", async () => {
    await expect(change("2M/4M", "2027-07-01", 182500)).rejects.toThrow(PolicyChangedError);
    await expect(change("1M/2M", "2027-07-01", 0)).rejects.toThrow(new InvalidCoverageError("General Liability already has $1M per occurrence, $2M aggregate on Jul 1 2027."));
    await expect(change("2M/4M", "2028-01-01", 0)).rejects.toThrow(InvalidDateError);
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Closed", expectedNetCents: -276000, expectedRefundCents: 276000 }, brokerId, { stripe: fakeStripe() });
    await expect(change("2M/4M", "2027-07-01", 92000)).rejects.toThrow(PolicyNotActiveError);
    expect((await workspace()).timeline.map((t) => t.type)).not.toContain("change_limit");
  });
});

describe("cancel the policy (T4): the debrief scenario, fully paid", () => {
  let policyId: string;
  let stripe: ReturnType<typeof fakeStripe>;
  const workspace = async () => (await getPolicyWorkspace(policyId))!;

  beforeEach(async () => {
    stripe = fakeStripe();
    policyId = await debriefScenario(stripe);
  });

  it("Preview of Jul 1 returns GL -$1,840.00 and Cyber -$920.00 and refunds $2,760.00 to PAY-000001, writing nothing", async () => {
    expect(await previewCancellation(policyId, { cancelDate: "2027-07-01" })).toMatchObject({
      lines: [
        {
          type: "return_premium",
          amountCents: -184000,
          effectiveDate: "2027-07-01",
          description: "General Liability return premium, Jul 1 2027 to Jan 1 2028 (184 unused days)",
          calc: { annualPremiumCents: 365000, coveredDays: 181, termDays: 365, chargedCents: 365000 },
        },
        {
          type: "return_premium",
          amountCents: -92000,
          effectiveDate: "2027-07-01",
          description: "Cyber Liability return premium, Jul 1 2027 to Jan 1 2028 (184 unused days)",
          calc: { annualPremiumCents: 182500, coveredDays: 122, termDays: 365, chargedCents: 153000 },
        },
      ],
      netCents: -276000,
      balanceCents: 0,
      newBalanceCents: -276000,
      refundCents: 276000,
      refunds: [{ paymentDisplayId: "PAY-000001", amountCents: 276000 }],
    });
    const ws = await workspace();
    expect(ws.policy.status).toBe("active");
    expect(ws.timeline).toHaveLength(2);
    expect(ws.refunds).toEqual([]);
  });

  it("Confirm of Jul 1 posts T3, cancels the policy at once, ends its coverages on Jul 1 and refunds $2,760.00 after commit: balance $0.00", async () => {
    const cancel = { cancelDate: "2027-07-01", reason: "Customer closed the business", expectedNetCents: -276000, expectedRefundCents: 276000 };
    expect(await cancelPolicy(policyId, cancel, brokerId, { stripe })).toEqual({
      transactionDisplayId: "CVL-2027-000001-T3",
      refunds: [{ displayId: "RFD-000001", amountCents: 276000, status: "succeeded" }],
    });

    const ws = await workspace();
    expect(ws.policy).toMatchObject({ status: "cancelled", cancelEffectiveDate: "2027-07-01" });
    expect(ws.coverages.map((c) => [c.code, c.effectiveDate, c.endDate])).toEqual([
      ["GL", "2027-01-01", "2027-07-01"],
      ["CYBER", "2027-03-01", "2027-07-01"],
    ]);
    expect(ws.timeline.at(-1)).toMatchObject({ displayId: "CVL-2027-000001-T3", type: "cancellation", effectiveDate: "2027-07-01", reason: "Customer closed the business", netCents: -276000 });
    expect(ws.statement.slice(-3).map((l) => [l.displayId, l.type, l.amountCents, l.balanceCents, l.transactionDisplayId])).toEqual([
      ["L-000004", "return_premium", -184000, -184000, "CVL-2027-000001-T3"],
      ["L-000005", "return_premium", -92000, -276000, "CVL-2027-000001-T3"],
      ["L-000006", "refund", 276000, 0, "CVL-2027-000001-T3"],
    ]);
    expect(ws.refunds).toMatchObject([{ displayId: "RFD-000001", paymentDisplayId: "PAY-000001", amountCents: 276000, status: "succeeded" }]);
    expect(stripe.calls.filter((c) => c.method === "refunds.create").map((c) => c.params)).toMatchObject([{ payment_intent: "pi_test_1", amount: 276000 }]);
    expect(ws).toMatchObject({ balanceCents: 0, premiumCents: 242000 }); // earned: GL 181000 + Cyber 61000

    await expect(cancelPolicy(policyId, cancel, brokerId, { stripe })).rejects.toThrow(PolicyNotActiveError);
  });

  it("the insured asked (short-rate) on Jul 1: GL -$1,656.00, Cyber -$828.00, one refund of $2,484.00; a pro-rata preview's net is refused", async () => {
    const cancel = { cancelDate: "2027-07-01", basis: "short_rate" as const, reason: "Insured sold the business", expectedNetCents: -276000, expectedRefundCents: 276000 };
    await expect(cancelPolicy(policyId, cancel, brokerId, { stripe, email: false })).rejects.toThrow(PolicyChangedError);

    expect(await previewCancellation(policyId, { cancelDate: "2027-07-01", basis: "short_rate" })).toMatchObject({ netCents: -248400, refundCents: 248400 });
    await cancelPolicy(policyId, { ...cancel, expectedNetCents: -248400, expectedRefundCents: 248400 }, brokerId, { stripe, email: false });

    const ws = await workspace();
    expect(ws.statement.slice(-3).map((l) => [l.type, l.amountCents, l.calc?.rule ?? null])).toEqual([
      ["return_premium", -165600, "short_rate"],
      ["return_premium", -82800, "short_rate"],
      ["refund", 248400, null],
    ]);
    expect(stripe.calls.filter((c) => c.method === "refunds.create").map((c) => c.params)).toMatchObject([{ amount: 248400 }]);
    expect(ws).toMatchObject({ balanceCents: 0, premiumCents: 269600 }); // earned: pro-rata 242000 + 27600 kept
  });

  it("an error after commit (Stripe's refund answer does not match) keeps the cancellation: the refund waits for Retry refund, the notice still goes out", async () => {
    const mismatched = {
      ...stripe,
      refunds: {
        ...stripe.refunds,
        async create(...args: Parameters<typeof stripe.refunds.create>) {
          return { ...(await stripe.refunds.create(...args)), amount: 1 };
        },
      },
    };
    const mailer = fakeMailer();
    const cancel = { cancelDate: "2027-07-01", reason: "Customer closed the business", expectedNetCents: -276000, expectedRefundCents: 276000 };

    expect(await cancelPolicy(policyId, cancel, brokerId, { stripe: mismatched, mailer })).toEqual({
      transactionDisplayId: "CVL-2027-000001-T3",
      refunds: [{ displayId: "RFD-000001", amountCents: 276000, status: "pending" }],
    });
    const ws = await workspace();
    expect(ws.policy.status).toBe("cancelled");
    expect(ws.refunds).toMatchObject([{ displayId: "RFD-000001", status: "pending", canRetry: true }]);
    expect(ws.balanceCents).toBe(-276000); // the credit is still owed until its refund lands
    expect(mailer.sent.map((m) => m.subject)).toEqual(["Your policy was cancelled [CVL-2027-000001-T3]"]);
  });

  it("cancelling on Feb 1, before Cyber starts, returns all of Cyber's charge: GL -$3,340.00, Cyber -$1,530.00, refund $4,870.00; Cyber ends where it starts", async () => {
    const { refunds } = await cancelPolicy(policyId, { cancelDate: "2027-02-01", reason: "Customer changed carrier", expectedNetCents: -487000, expectedRefundCents: 487000 }, brokerId, { stripe });
    expect(refunds).toEqual([{ displayId: "RFD-000001", amountCents: 487000, status: "succeeded" }]);

    const ws = await workspace();
    expect(ws.statement.filter((l) => l.type === "return_premium").map((l) => l.amountCents)).toEqual([-334000, -153000]);
    // Never in force: zero days (Mar 1 to Mar 1) rather than an end before its start.
    expect(ws.coverages.map((c) => [c.code, c.effectiveDate, c.endDate])).toEqual([
      ["GL", "2027-01-01", "2027-02-01"],
      ["CYBER", "2027-03-01", "2027-03-01"],
    ]);
    expect(ws).toMatchObject({ balanceCents: 0, premiumCents: 31000 }); // earned: GL 31 days
  });

  it("the term start is a flat cancellation; a date outside the term or a preview that no longer matches is refused, writing nothing", async () => {
    expect(await previewCancellation(policyId, { cancelDate: "2027-01-01" })).toMatchObject({ netCents: -518000, refundCents: 518000 }); // everything back
    const cancel = (cancelDate: string, expectedNetCents: number, expectedRefundCents: number) =>
      cancelPolicy(policyId, { cancelDate, reason: "Customer closed the business", expectedNetCents, expectedRefundCents }, brokerId, { stripe });

    await expect(previewCancellation(policyId, { cancelDate: "2026-12-18" })).rejects.toThrow(InvalidDateError);
    await expect(cancel("2028-01-01", 0, 0)).rejects.toThrow(InvalidDateError);
    await expect(cancel("2027-07-01", -276000, 270000)).rejects.toThrow(PolicyChangedError); // the refund differs
    await expect(cancel("2027-07-01", -270000, 276000)).rejects.toThrow(PolicyChangedError); // the net differs

    const ws = await workspace();
    expect(ws.policy.status).toBe("active");
    expect(ws.timeline).toHaveLength(2);
    expect(ws.refunds).toEqual([]);
    expect(stripe.calls.filter((c) => c.method === "refunds.create")).toEqual([]);
  });
});

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Runs `work` in a transaction and keeps it open, holding the locks it took, until release(). */
async function holdOpen(work: (tx: Tx) => Promise<unknown>) {
  let ready!: () => void;
  let release!: () => void;
  const held = new Promise<void>((r) => (ready = r));
  const done = db.transaction(async (tx) => {
    await work(tx);
    ready();
    await new Promise<void>((r) => (release = r));
  });
  await Promise.race([held, done]);
  return { release: () => release(), done };
}

/** True when `p` has not settled after a moment: it is waiting on a lock. */
const stillWaiting = (p: Promise<unknown>) => Promise.race([p.then(() => false, () => false), new Promise<boolean>((r) => setTimeout(() => r(true), 300))]);

describe("reinstate: the debrief scenario cancelled Jul 1 and refunded $2,760.00", () => {
  let policyId: string;
  let stripe: ReturnType<typeof fakeStripe>;
  const workspace = async () => (await getPolicyWorkspace(policyId))!;
  const reinstate = (expectedNetCents: number, deps = {}) => reinstatePolicy(policyId, { reason: "Customer reopened the business", expectedNetCents }, brokerId, deps);

  beforeEach(async () => {
    stripe = fakeStripe();
    policyId = await debriefScenario(stripe);
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Customer closed the business", expectedNetCents: -276000, expectedRefundCents: 276000 }, brokerId, { stripe });
  });

  it("Preview reverses each return premium and charge and re-bills the original dates: net +$2,760.00 due, writing nothing", async () => {
    expect(await previewReinstatement(policyId)).toMatchObject({
      lines: [
        { type: "premium_reversal", amountCents: 184000, description: "Reversal of L-000004: General Liability return premium, Jul 1 2027 to Jan 1 2028 (184 unused days)" },
        { type: "premium_reversal", amountCents: -365000 },
        { type: "premium_charge", amountCents: 365000, calc: { coveredDays: 365, from: "2027-01-01", to: "2028-01-01" } },
        { type: "premium_reversal", amountCents: 92000 },
        { type: "premium_reversal", amountCents: -153000 },
        { type: "premium_charge", amountCents: 153000, calc: { coveredDays: 306, from: "2027-03-01", to: "2028-01-01" } },
      ],
      netCents: 276000,
      balanceCents: 0,
      newBalanceCents: 276000,
    });
    expect((await workspace()).policy.status).toBe("cancelled");
  });

  it("Confirm posts T4, makes the policy active with its coverages back to their dates, $2,760.00 due, and emails the endorsement", async () => {
    const mailer = fakeMailer();
    await expect(reinstate(275000)).rejects.toThrow(PolicyChangedError);

    expect(await reinstate(276000, { mailer })).toEqual({ transactionDisplayId: "CVL-2027-000001-T4" });

    const ws = await workspace();
    expect(ws.policy).toMatchObject({ status: "active", cancelEffectiveDate: null });
    expect(ws.coverages.filter((c) => !c.supersededBy).map((c) => [c.code, c.effectiveDate, c.endDate])).toEqual([
      ["GL", "2027-01-01", "2028-01-01"],
      ["CYBER", "2027-03-01", "2028-01-01"],
    ]);
    expect(ws.timeline.at(-1)).toMatchObject({ displayId: "CVL-2027-000001-T4", type: "reinstatement", effectiveDate: "2027-07-01", reason: "Customer reopened the business", netCents: 276000 });
    expect(ws.statement.filter((l) => ["L-000004", "L-000005"].includes(l.displayId)).map((l) => [l.displayId, l.reversedByDisplayId])).toEqual([
      ["L-000004", "L-000007"],
      ["L-000005", "L-000010"],
    ]);
    expect(ws).toMatchObject({ balanceCents: 276000, premiumCents: 518000 });
    expect(mailer.sent.at(-1)!.subject).toBe("Your policy was reinstated [CVL-2027-000001-T4]");
    await expect(reinstate(276000)).rejects.toThrow(new PolicyNotCancelledError("Only a cancelled policy can be reinstated."));
  });

  it("the trace drawer explains a reversed return premium as the unused days charged again, and the re-billed charge as replacing the old charge only", async () => {
    await reinstate(276000);
    const traces = traceStatement(await workspace(), "broker");
    const reversed = traces.find((t) => t.displayId === "L-000007")!;
    expect([reversed.title, reversed.sentence, reversed.formula]).toEqual([
      "General Liability return premium reversed",
      "Reinstating takes back the $1,840.00 returned for General Liability's unused days from Jul 1, 2027, so it is charged again.",
      "$3,650.00 − $3,650.00 × 181 ÷ 365 = $1,840.00",
    ]);
    expect(traces.find((t) => t.displayId === "L-000009")!.facts.find((f) => f.label === "Linked lines")!.value).toBe("Replaces L-000001 (reversed by L-000008)");
  });

  it("can be cancelled again later: Oct 1 returns GL -$920.00 and Cyber -$460.00 from the reinstated rows, nothing to refund while $2,760.00 is due", async () => {
    await reinstate(276000);
    const again = await previewCancellation(policyId, { cancelDate: "2027-10-01" });
    expect(again).toMatchObject({ netCents: -138000, refundCents: 0 });
  });
});

describe("cancel while money moves: GL only, unpaid", () => {
  let policyId: string;
  let customerId: string;
  let stripe: ReturnType<typeof fakeStripe>;
  const cancel = (expectedNetCents: number, expectedRefundCents: number) =>
    cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Customer closed the business", expectedNetCents, expectedRefundCents }, brokerId, { stripe });

  beforeEach(async () => {
    stripe = fakeStripe();
    ({ policyId } = await issuePolicy(newco({ includeCyber: false, expectedNetCents: 365000 }), brokerId, { stripe }));
    customerId = (await getPolicyWorkspace(policyId))!.customer.id;
  });

  it("is refused while a bank payment is pending, naming the payment", async () => {
    await startBankPayment({ policyId, customerId, testOutcome: "processing" }, { stripe, request: { ipAddress: "127.0.0.1", userAgent: "vitest" } });
    await expect(previewCancellation(policyId, { cancelDate: "2027-07-01" })).rejects.toThrow("Wait for PAY-000001 to settle before cancelling.");
    await expect(cancel(-184000, 0)).rejects.toThrow(PendingPaymentError);
  });

  it("a payment webhook and a cancellation on the same policy wait for each other on the policy lock", async () => {
    // The customer pays in Checkout while the broker cancels; the broker previewed before the money landed.
    await startCardPayment({ policyId, customerId }, { stripe, appUrl: "https://coverline.test" });
    const intent = stripe.pay([...stripe.sessions.keys()][0]);
    expect(await previewCancellation(policyId, { cancelDate: "2027-07-01" })).toMatchObject({ netCents: -184000, refundCents: 0, newBalanceCents: 181000 });

    // 1. The webhook is posting the payment and holds the lock: the cancellation waits for it,
    //    then sees the payment (now a $1,840.00 refund, not $0.00) and refuses.
    const webhook = await holdOpen((tx) => applyPaymentIntent(tx, intent));
    const cancelling = cancel(-184000, 0);
    expect(await stillWaiting(cancelling)).toBe(true);
    webhook.release();
    await webhook.done;
    await expect(cancelling).rejects.toThrow(PolicyChangedError);

    // 2. The cancellation holds the lock (it takes it first): a webhook arriving meanwhile waits for it.
    const cancellation = await holdOpen((tx) => tx.select({ id: policies.id }).from(policies).where(eq(policies.id, policyId)).for("update"));
    const redelivered = handleStripeEvent(stripeEvent("evt_redelivered", "payment_intent.succeeded", intent.id), { stripe });
    expect(await stillWaiting(redelivered)).toBe(true);
    cancellation.release();
    await cancellation.done;
    expect(await redelivered).toEqual({ status: 200, outcome: "already_applied" });

    // Previewed again with the payment in, the cancellation posts and refunds the unused $1,840.00.
    expect(await cancel(-184000, 184000)).toMatchObject({ refunds: [{ displayId: "RFD-000001", amountCents: 184000, status: "succeeded" }] });
    expect(await getPolicyWorkspace(policyId)).toMatchObject({ balanceCents: 0, premiumCents: 181000 });
  });
});

describe("listPolicies (broker home)", () => {
  /**
   * CVL-2027-000001 Newco: the debrief scenario, Cyber then corrected to Mar 8 = a $35.00 credit (golden table).
   * CVL-2027-000002 Brightpath: GL only, cancelled on the term start before paying = everything returned.
   * CVL-2027-000003 Northwind: GL + Cyber from Jan 1, unpaid.
   */
  async function book() {
    const stripe = fakeStripe();
    const newcoId = await debriefScenario(stripe);
    const cyber = (await getPolicyWorkspace(newcoId))!.coverages.find((c) => c.code === "CYBER")!;
    await correctEffectiveDate(newcoId, { coverageId: cyber.id, newEffectiveDate: "2027-03-08", reason: "Broker keyed the wrong date", expectedNetCents: -3500 }, brokerId);

    const brightpath = { ...newco({ email: "ops@brightpath.test", includeCyber: false, expectedNetCents: 365000 }), customer: { legalName: "Brightpath Labs Inc.", email: "ops@brightpath.test" } };
    const { policyId: brightpathId } = await issuePolicy(brightpath, brokerId, { stripe });
    await cancelPolicy(brightpathId, { cancelDate: "2027-01-01", reason: "Customer changed carrier", expectedNetCents: -365000, expectedRefundCents: 0 }, brokerId, { stripe });

    await issuePolicy({ ...newco({ email: "ap@northwind.test" }), customer: { legalName: "Northwind Test Co", email: "ap@northwind.test" } }, brokerId, { stripe });
  }

  it("lists every policy, last activity first, with its customer, status, term, live coverages, balance and premium", async () => {
    await book();
    const { rows } = await listPolicies();

    expect(rows.map((r) => [r.policyNumber, r.customerName, r.status, r.termStart, r.termEnd, r.cancelEffectiveDate, r.coverageCodes, r.balanceCents, r.premiumCents])).toEqual([
      ["CVL-2027-000003", "Northwind Test Co", "active", "2027-01-01", "2028-01-01", null, ["GL", "CYBER"], 547500, 547500],
      ["CVL-2027-000002", "Brightpath Labs Inc.", "cancelled", "2027-01-01", "2028-01-01", "2027-01-01", ["GL"], 0, 0],
      ["CVL-2027-000001", "Newco Robotics Inc.", "active", "2027-01-01", "2028-01-01", null, ["GL", "CYBER"], -3500, 514500],
    ]);
    expect(rows[0].lastActivityAt).toBeInstanceOf(Date);
  });

  it("sums the whole book into the KPI strip: active policies, premium, total due and total credit", async () => {
    await book();
    expect((await listPolicies()).kpis).toEqual({ activePolicies: 2, premiumCents: 1062000, totalDueCents: 547500, totalCreditCents: 3500 });
  });

  it("searches by policy number or customer name, ignoring case; the KPIs still cover the whole book", async () => {
    await book();
    const numbers = async (search: string) => (await listPolicies(search)).rows.map((r) => r.policyNumber);

    expect(await numbers("newco")).toEqual(["CVL-2027-000001"]);
    expect(await numbers("cvl-2027-000002")).toEqual(["CVL-2027-000002"]);
    expect(await numbers("  ")).toHaveLength(3);
    expect(await numbers("nobody")).toEqual([]);
    expect((await listPolicies("nobody")).kpis.activePolicies).toBe(2);
  });

  it("is empty with zero KPIs before any policy exists", async () => {
    expect(await listPolicies()).toEqual({ rows: [], kpis: { activePolicies: 0, premiumCents: 0, totalDueCents: 0, totalCreditCents: 0 } });
  });
});

describe("the ledger's database guards (they hold even if service code is wrong)", () => {
  /** The Postgres error behind Drizzle's wrapper, or null if the statement went through. */
  const refusal = (query: Promise<unknown>) => query.then(() => null, (error: { cause?: unknown }) => error.cause ?? error);
  const again = (l: typeof ledgerEntries.$inferSelect) => ({
    policyId: l.policyId, type: l.type, amountCents: l.amountCents, effectiveDate: l.effectiveDate, transactionId: l.transactionId,
    coverageId: l.coverageId, paymentId: l.paymentId, reversesEntryId: l.reversesEntryId, calc: l.calc, description: l.description,
  });

  it("the append-only trigger refuses UPDATE and DELETE on ledger lines", async () => {
    const policyId = await debriefScenario();
    const mine = eq(ledgerEntries.policyId, policyId);

    expect(await refusal(db.update(ledgerEntries).set({ description: "edited" }).where(mine))).toMatchObject({ message: "ledger_entries is append-only" });
    expect(await refusal(db.delete(ledgerEntries).where(mine))).toMatchObject({ message: "ledger_entries is append-only" });
    expect(await db.select().from(ledgerEntries).where(mine)).toHaveLength(3);
  });

  it("a coverage takes one charge, a payment posts one line, and a line is reversed once", async () => {
    const policyId = await debriefScenario();
    const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER")!;
    await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: "Customer gave the wrong start date", expectedNetCents: 3500 }, brokerId);
    const lines = await db.select().from(ledgerEntries).where(eq(ledgerEntries.policyId, policyId));
    const first = (type: string) => lines.find((l) => l.type === type)!;

    expect(await refusal(db.insert(ledgerEntries).values(again(first("premium_charge"))))).toMatchObject({ code: "23505", constraint: "one_charge_per_coverage" });
    expect(await refusal(db.insert(ledgerEntries).values(again(first("payment"))))).toMatchObject({ code: "23505", constraint: "one_line_per_payment" });
    expect(await refusal(db.insert(ledgerEntries).values(again(first("premium_reversal"))))).toMatchObject({ code: "23505", constraint: "ledger_entries_reverses_entry_id_unique" });
  });
});
