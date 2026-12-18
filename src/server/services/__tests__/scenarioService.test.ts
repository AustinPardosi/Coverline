// Service seam: real Postgres, fake Stripe. The scenario's numbers are SPEC "Core workflow" steps 1 to 4.
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { db } from "@/server/db/client";
import { truncateAll } from "@/server/db/truncate";
import { handleStripeEvent } from "@/server/services/eventService";
import { applyDisputesOf } from "@/server/services/paymentService";
import { getPolicyWorkspace } from "@/server/services/policyService";
import { refundCredit } from "@/server/services/refundService";
import { createDemoBook, createScenarioPolicy } from "@/server/services/scenarioService";
import { seedDemoPeople } from "@/server/test/demoPeople";
import { fakeStripe, stripeEvent } from "@/server/test/fakeStripe";

let brokerId: string;

beforeEach(async () => {
  await truncateAll(db);
  ({ brokerId } = await seedDemoPeople());
});

describe("createScenarioPolicy", () => {
  it("issues GL from Jan 1 2027 and adds Cyber from Mar 1 for Acme Robotics, each paid at once by a server-confirmed test card, with no email", async () => {
    const stripe = fakeStripe();
    const { policyId } = await createScenarioPolicy(brokerId, { stripe });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.policy).toMatchObject({ policyNumber: "CVL-2027-000001", status: "active", termStart: "2027-01-01", termEnd: "2028-01-01" });
    expect(ws.customer).toMatchObject({ displayId: "CUS-000001", legalName: "Acme Robotics Inc.", email: DEMO_POLICYHOLDER_EMAIL });
    expect(ws.statement.map((r) => [r.displayId, r.type, r.amountCents, r.balanceCents, r.transactionDisplayId])).toEqual([
      ["L-000001", "premium_charge", 365000, 365000, "CVL-2027-000001-T1"],
      ["L-000002", "payment", -365000, 0, null],
      ["L-000003", "premium_charge", 153000, 153000, "CVL-2027-000001-T2"],
      ["L-000004", "payment", -153000, 0, null],
    ]);
    expect(ws.balanceCents).toBe(0);
    expect(ws.timeline.map((t) => [t.displayId, t.type, t.effectiveDate, t.actorName])).toEqual([
      ["CVL-2027-000001-T1", "new_business", "2027-01-01", "Jordan Lee"],
      ["CVL-2027-000001-T2", "add_coverage", "2027-03-01", "Jordan Lee"],
    ]);
    expect(ws.payments.map((p) => [p.displayId, p.method, p.status, p.amountCents])).toEqual([
      ["PAY-000001", "card", "succeeded", 365000],
      ["PAY-000002", "card", "succeeded", 153000],
    ]);
    expect(ws.documents.map((d) => [d.kind, d.email])).toEqual([
      ["declarations", null],
      ["endorsement", null],
    ]);

    const creates = stripe.calls.filter((c) => c.method === "paymentIntents.create");
    expect(creates.map((c) => c.params)).toMatchObject([
      { amount: 365000, currency: "usd", allowed_payment_method_types: ["card"], payment_method: "pm_card_visa", confirm: true, metadata: { payment_id: ws.payments[0].id } },
      { amount: 153000, currency: "usd", allowed_payment_method_types: ["card"], payment_method: "pm_card_visa", confirm: true, metadata: { payment_id: ws.payments[1].id } },
    ]);
    expect(creates[0].options).toEqual({ idempotencyKey: `PAY-000001:create:${ws.payments[0].id}` });
  });

  it("the webhook that follows each payment finds it already applied: still four lines", async () => {
    const stripe = fakeStripe();
    const { policyId } = await createScenarioPolicy(brokerId, { stripe });

    expect(await handleStripeEvent(stripeEvent("evt_1", "payment_intent.succeeded", "pi_test_1"), { stripe })).toEqual({ status: 200, outcome: "already_applied" });
    expect(await handleStripeEvent(stripeEvent("evt_2", "payment_intent.succeeded", "pi_test_2"), { stripe })).toEqual({ status: 200, outcome: "already_applied" });
    expect((await getPolicyWorkspace(policyId))!.statement).toHaveLength(4);
  });

  it("each click is a fresh copy for the same customer: CVL-2027-000002 with its own lines", async () => {
    const stripe = fakeStripe();
    const first = await createScenarioPolicy(brokerId, { stripe });
    const second = await createScenarioPolicy(brokerId, { stripe });
    const [a, b] = await Promise.all([getPolicyWorkspace(first.policyId), getPolicyWorkspace(second.policyId)]);

    expect(b!.policy.policyNumber).toBe("CVL-2027-000002");
    expect(b!.customer.id).toBe(a!.customer.id);
    expect(b!.statement.map((r) => [r.displayId, r.amountCents, r.balanceCents])).toEqual([
      ["L-000005", 365000, 365000],
      ["L-000006", -365000, 0],
      ["L-000007", 153000, 153000],
      ["L-000008", -153000, 0],
    ]);
    expect(a!.balanceCents).toBe(0);
  });

  // Demo scenarios: the paid scenario, then one more real action each, with the golden numbers.
  it.each([
    ["correction_due", "correct_effective_date", [-153000, 156500], 3500, "active"],
    ["correction_credit", "correct_effective_date", [-153000, 149500], -3500, "active"],
    ["limits", "change_limit", [-365000, 181000, 276000], 92000, "active"],
    ["cancelled", "cancellation", [-184000, -92000, 276000], 0, "cancelled"],
  ] as const)("%s: T3 is %s, posting %j, leaving %i, with no email", async (scenario, type, amounts, balance, status) => {
    const { policyId } = await createScenarioPolicy(brokerId, { stripe: fakeStripe() }, scenario);
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.timeline.map((t) => t.type)).toEqual(["new_business", "add_coverage", type]);
    expect(ws.statement.slice(4).map((l) => l.amountCents)).toEqual(amounts); // after the paid scenario's four lines
    expect(ws.balanceCents).toBe(balance);
    expect(ws.policy.status).toBe(status);
    expect(ws.documents.every((d) => d.email === null)).toBe(true);
  });

  it("the correction credit is ready for Refund credit; the cancellation refunded $2,760.00 from the $3,650.00 payment", async () => {
    const stripe = fakeStripe(); // one fake for both: its test ids would repeat
    const credit = (await getPolicyWorkspace((await createScenarioPolicy(brokerId, { stripe }, "correction_credit")).policyId))!;
    expect(credit.refundableCreditCents).toBe(3500);

    const cancelled = (await getPolicyWorkspace((await createScenarioPolicy(brokerId, { stripe }, "cancelled")).policyId))!;
    expect(cancelled.refunds.map((r) => [r.status, r.amountCents, r.paymentDisplayId])).toEqual([["succeeded", 276000, "PAY-000003"]]);
  });

  it("disputed: the Cyber payment is made with Stripe's dispute test card, disputed at once and applied without waiting for the webhook: $1,530.00 due again", async () => {
    const stripe = fakeStripe();
    const { policyId } = await createScenarioPolicy(brokerId, { stripe }, "disputed");
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(stripe.calls.filter((c) => c.method === "paymentIntents.create").map((c) => (c.params as { payment_method: string }).payment_method)).toEqual(["pm_card_visa", "pm_card_createDispute"]);
    expect(ws.statement.map((r) => [r.displayId, r.type, r.amountCents, r.balanceCents])).toEqual([
      ["L-000001", "premium_charge", 365000, 365000],
      ["L-000002", "payment", -365000, 0],
      ["L-000003", "premium_charge", 153000, 153000],
      ["L-000004", "payment", -153000, 0],
      ["L-000005", "dispute", 153000, 153000],
    ]);
    expect(ws.payments[1]).toMatchObject({ displayId: "PAY-000002", status: "succeeded", disputeStatus: "needs_response", disputeReason: "fraudulent", refundable: false });
    expect(await handleStripeEvent(stripeEvent("evt_1", "charge.dispute.created", ws.payments[1].stripeDisputeId!), { stripe })).toEqual({ status: 200, outcome: "already_applied" });
  });

  it("golden: the dispute on the $1,530.00 Cyber payment is won: dispute +153000, then dispute_reversal -153000", async () => {
    const stripe = fakeStripe();
    const { policyId } = await createScenarioPolicy(brokerId, { stripe }, "disputed");
    const cyberIntent = (await getPolicyWorkspace(policyId))!.payments[1].stripePaymentIntentId!;
    stripe.disputePayment(cyberIntent, { status: "won" });
    await applyDisputesOf(cyberIntent, { stripe });

    const ws = (await getPolicyWorkspace(policyId))!;
    expect(ws.statement.slice(-2).map((r) => [r.type, r.amountCents, r.balanceCents])).toEqual([
      ["dispute", 153000, 153000],
      ["dispute_reversal", -153000, 0],
    ]);
  });

  it("golden: Refund credit skips a disputed payment Stripe will not refund: disputed 365000 + 153000, refund 3500 comes from the 153000", async () => {
    const stripe = fakeStripe();
    const { policyId } = await createScenarioPolicy(brokerId, { stripe }, "correction_credit");
    const glIntent = (await getPolicyWorkspace(policyId))!.payments[0].stripePaymentIntentId!;
    stripe.disputePayment(glIntent, { status: "won" }); // the funds came back, but Stripe still refuses refunds on that charge
    await applyDisputesOf(glIntent, { stripe });

    await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe });
    const ws = (await getPolicyWorkspace(policyId))!;
    expect(ws.payments.map((p) => [p.displayId, p.amountCents, p.refundable])).toEqual([
      ["PAY-000001", 365000, false],
      ["PAY-000002", 153000, true],
    ]);
    expect(ws.refunds.map((r) => [r.amountCents, r.paymentDisplayId])).toEqual([[3500, "PAY-000002"]]);
  });

  it("refuses when the seeded Acme Robotics is missing", async () => {
    await truncateAll(db);
    await expect(createScenarioPolicy(brokerId, { stripe: fakeStripe() })).rejects.toThrow("Acme Robotics Inc. not found.");
  });
});

describe("createDemoBook", () => {
  // Hand-worked from RATING_V2 (rate per $1,000 of revenue) and the pro-rata formula; days counted on a calendar.
  it("adds six customers, each policy in a different state, every number from the engine; run again, it adds nothing", async () => {
    const stripe = fakeStripe();
    const book = await createDemoBook(brokerId, { stripe });
    expect(book.map((b) => b.legalName)).toEqual([
      "Bluewater Freight LLC",
      "Harbor & Pine Coffee Co.",
      "Kestrel Health Analytics Inc.",
      "Quill & Ledger Accounting LLP",
      "Redwood Ridge Solar Inc.",
      "Kite Hill Drone Works Inc.",
    ]);

    const ws = await Promise.all(book.map((b) => getPolicyWorkspace(b.policyId!).then((w) => w!)));
    const [bluewater, harbor, kestrel, quill, redwood, kite] = ws;
    // $10M: GL 1460000 + Cyber 730000 paid; GL $2M/$4M from Apr 1: -1460000 + 360000 (90 days) + 1650000 (275 days at 150%)
    expect(bluewater.statement.slice(-3).map((l) => l.amountCents)).toEqual([-1460000, 360000, 1650000]);
    expect(bluewater.balanceCents).toBe(550000);
    // $300k: GL rated 43800, the 100000 minimum applies; nothing paid yet
    expect([harbor.balanceCents, harbor.payments.length]).toEqual([100000, 0]);
    // $6M: GL 876000 + Cyber 438000, paid in full
    expect([kestrel.premiumCents, kestrel.balanceCents]).toEqual([1314000, 0]);
    // $1.8M from Jan 15: the insured cancels Jun 15 (151 days used), short-rate: GL -138672, Cyber -69336, refunded
    expect(quill.policy.status).toBe("cancelled");
    expect(quill.statement.filter((l) => l.type === "return_premium").map((l) => [l.amountCents, l.calc?.rule])).toEqual([
      [-138672, "short_rate"],
      [-69336, "short_rate"],
    ]);
    expect(quill.refunds.map((r) => [r.amountCents, r.status])).toEqual([[208008, "succeeded"]]);
    expect(quill.balanceCents).toBe(0);
    // $4.2M: GL 613200 paid; Cyber (306600 a year) from Mar 1, 257040, paid; corrected to Mar 8: 251160, a 5880 credit
    expect(redwood.balanceCents).toBe(-5880);
    // $3M from Feb 1: GL 438000 + Cyber 219000 paid with Stripe's dispute card: disputed, all of it due again
    expect(kite.payments.map((p) => [p.amountCents, p.status, p.disputeStatus])).toEqual([[657000, "succeeded", "needs_response"]]);
    expect(kite.balanceCents).toBe(657000);
    expect(ws.map((w) => w.policy.policyNumber.slice(0, 9))).toEqual(Array(6).fill("CVL-2027-"));

    const again = await createDemoBook(brokerId, { stripe });
    expect(again.every((b) => b.policyId === null)).toBe(true); // each customer already there: skipped
  });
});

