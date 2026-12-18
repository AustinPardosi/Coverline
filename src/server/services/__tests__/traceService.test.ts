// Service seam: real Postgres, fake Stripe and Mailtrap. The L-000006 example is SPEC's trace drawer table; amounts are golden numbers.
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { truncateAll } from "@/server/db/truncate";
import { handleStripeEvent } from "@/server/services/eventService";
import { cancelPolicy, correctEffectiveDate, getPolicyWorkspace } from "@/server/services/policyService";
import { createScenarioPolicy } from "@/server/services/scenarioService";
import { traceStatement, type Trace } from "@/server/services/traceService";
import { seedDemoPeople } from "@/server/test/demoPeople";
import { fakeMailer } from "@/server/test/fakeMailer";
import { fakeStripe, stripeEvent } from "@/server/test/fakeStripe";

const recorded = (effective: string) => expect.stringMatching(new RegExp(`^${effective} · recorded [A-Z][a-z]{2} \\d{1,2}, \\d{4}, \\d{2}:\\d{2} UTC$`));
// Nothing internal may reach the policyholder: line, policy, payment, refund, document, Stripe or Mailtrap IDs, or ledger/transaction type names.
const INTERNAL = /L-\d|CVL-|PAY-|RFD-|DOC-|pi_|re_|mt_|_(charge|reversal|premium|business|effective_date)\b/;

let brokerId: string;
let stripe: ReturnType<typeof fakeStripe>;
let policyId: string;

beforeEach(async () => {
  await truncateAll(db);
  ({ brokerId } = await seedDemoPeople());
  stripe = fakeStripe();
  // L-000001 GL charge, L-000002 PAY-000001, L-000003 Cyber from Mar 1, L-000004 PAY-000002: balance 0.
  ({ policyId } = await createScenarioPolicy(brokerId, { stripe }));
});

const traces = async (audience: "broker" | "policyholder") => traceStatement((await getPolicyWorkspace(policyId))!, audience);
const byLine = (all: Trace[], displayId: string) => all.find((t) => t.displayId === displayId)!;

/** SPEC step 5: Cyber corrected to Feb 22 (T3). L-000005 reverses L-000003, L-000006 charges 313 days. */
async function correctToFeb22() {
  const ws = (await getPolicyWorkspace(policyId))!;
  const cyber = ws.coverages.find((c) => c.code === "CYBER")!;
  await correctEffectiveDate(
    policyId,
    { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: "Start date was Feb 22 per signed application", expectedNetCents: 3500 },
    brokerId,
    { mailer: fakeMailer() },
  );
}

describe("traceStatement for the broker", () => {
  it("explains the corrected Cyber charge L-000006 exactly as SPEC's trace drawer table", async () => {
    await correctToFeb22();
    expect(byLine(await traces("broker"), "L-000006")).toEqual({
      lineId: expect.any(String),
      displayId: "L-000006",
      title: "Cyber Liability premium",
      amountCents: 156500,
      sentence: "Cyber Liability from Feb 22, 2027 to Jan 1, 2028 is 313 days of a 365-day term.",
      formula: "$1,825.00 × 313 ÷ 365 = $1,565.00",
      facts: [
        { label: "Caused by", value: "CVL-2027-000001-T3 · Correction: effective date" },
        { label: "Effective", value: recorded("Feb 22, 2027") },
        { label: "Rated on revenue", value: "$2,500,000 ÷ $1,000 × $0.73 = $1,825.00" },
        { label: "By", value: "Jordan Lee" },
        { label: "Reason", value: "Start date was Feb 22 per signed application" },
        { label: "Linked lines", value: "Replaces L-000003 (reversed by L-000005)" },
        { label: "Mailtrap", value: "mt_1" },
      ],
      balanceBeforeCents: -153000,
      balanceAfterCents: 3500,
    });
  });

  it("explains the reversal L-000005 with the reversed line's formula, negated", async () => {
    await correctToFeb22();
    expect(byLine(await traces("broker"), "L-000005")).toMatchObject({
      title: "Cyber Liability premium reversed",
      amountCents: -153000,
      sentence: "Takes back the earlier Cyber Liability charge for Mar 1, 2027 to Jan 1, 2028 (306 days) in full.",
      formula: "−($1,825.00 × 306 ÷ 365) = −$1,530.00",
      facts: expect.arrayContaining([
        { label: "Caused by", value: "CVL-2027-000001-T3 · Correction: effective date" },
        { label: "Linked lines", value: "Reverses L-000003" },
      ]),
      balanceBeforeCents: 0,
      balanceAfterCents: -153000,
    });
    expect(byLine(await traces("broker"), "L-000003").facts).toContainEqual({ label: "Linked lines", value: "Reversed by L-000005" });
  });

  it("explains a payment with its Stripe PaymentIntent and no formula", async () => {
    expect(byLine(await traces("broker"), "L-000004")).toEqual({
      lineId: expect.any(String),
      displayId: "L-000004",
      title: "Payment",
      amountCents: -153000,
      sentence: "PAY-000002 by card: $1,530.00 received.",
      formula: null,
      facts: [
        { label: "Caused by", value: "PAY-000002 · Card payment, succeeded" },
        { label: "Effective", value: expect.stringMatching(/ · recorded /) },
        { label: "Stripe", value: "pi_test_2" },
      ],
      balanceBeforeCents: 153000,
      balanceAfterCents: 0,
    });
  });

  it("explains a card dispute and its win: the payment taken back and returned, with Stripe's dispute ID", async () => {
    ({ policyId } = await createScenarioPolicy(brokerId, { stripe }, "disputed")); // CVL-2027-000002: L-000009 disputes PAY-000004
    const intentId = (await getPolicyWorkspace(policyId))!.payments[1].stripePaymentIntentId!;
    const dispute = stripe.disputePayment(intentId, { status: "won" });
    await handleStripeEvent(stripeEvent("evt_won", "charge.dispute.funds_reinstated", dispute.id), { stripe });
    const broker = await traces("broker");

    expect(byLine(broker, "L-000009")).toMatchObject({
      title: "Payment disputed",
      sentence: "The cardholder disputed PAY-000004 as fraudulent, so the card issuer took the $1,530.00 back and it is due again.",
      formula: null,
      facts: [
        { label: "Caused by", value: "PAY-000004 · Card payment, succeeded" },
        { label: "Effective", value: expect.stringMatching(/ · recorded /) },
        { label: "Linked lines", value: "Takes back L-000008 (PAY-000004) · Reversed by L-000010" },
        { label: "Stripe", value: dispute.id },
      ],
    });
    expect(byLine(broker, "L-000010")).toMatchObject({
      title: "Dispute won",
      sentence: "The card issuer decided the dispute on PAY-000004 for us and returned the $1,530.00, so the payment counts again.",
      facts: expect.arrayContaining([{ label: "Linked lines", value: "Reverses L-000009" }]),
    });
    expect(byLine(broker, "L-000008").facts).toContainEqual({ label: "Linked lines", value: "Disputed by L-000009" });

    const plain = await traces("policyholder");
    expect(plain.slice(-2).map((t) => [t.title, t.sentence])).toEqual([
      ["Payment taken back by your bank", "Your bank took back your $1,530.00 card payment after a dispute, so it is due again."],
      ["Dispute closed", "The dispute on your $1,530.00 card payment was closed and the money came back, so that payment counts again."],
    ]);
    for (const t of plain) expect(JSON.stringify(t)).not.toMatch(INTERNAL);
  });

  it("explains a cancellation on Jul 1: return premiums, the refund and the refund reversal when Stripe later fails it", async () => {
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Customer changed carrier", expectedNetCents: -276000, expectedRefundCents: 276000 }, brokerId, {
      stripe,
      mailer: fakeMailer(),
    });
    stripe.settleRefund("re_test_1", "failed", "expired_or_canceled_card");
    await handleStripeEvent(stripeEvent("evt_refund_failed", "refund.failed", "re_test_1"), { stripe });
    const all = await traces("broker");

    expect(all.map((t) => [t.displayId, t.title, t.amountCents])).toEqual([
      ["L-000001", "General Liability premium", 365000],
      ["L-000002", "Payment", -365000],
      ["L-000003", "Cyber Liability premium", 153000],
      ["L-000004", "Payment", -153000],
      ["L-000005", "General Liability return premium", -184000],
      ["L-000006", "Cyber Liability return premium", -92000],
      ["L-000007", "Refund", 276000],
      ["L-000008", "Refund failed", -276000],
    ]);
    expect(byLine(all, "L-000006")).toMatchObject({
      sentence: "Cyber Liability was in force from Mar 1, 2027 to Jul 1, 2027, 122 days of a 365-day term. That earns $610.00 of the $1,530.00 charged; the other $920.00 comes back.",
      formula: "−($1,530.00 − $1,825.00 × 122 ÷ 365) = −$920.00",
      facts: expect.arrayContaining([
        { label: "Caused by", value: "CVL-2027-000001-T3 · Cancellation" },
        { label: "Reason", value: "Customer changed carrier" },
      ]),
    });
    expect(byLine(all, "L-000007")).toMatchObject({
      sentence: "RFD-000001 sends $2,760.00 back to the card used for PAY-000001.",
      formula: null,
      facts: expect.arrayContaining([
        { label: "Caused by", value: "CVL-2027-000001-T3 · Cancellation" },
        { label: "Linked lines", value: "Refunds L-000002 (PAY-000001) · Reversed by L-000008" },
        { label: "Stripe", value: "re_test_1" },
      ]),
      balanceBeforeCents: -276000,
      balanceAfterCents: 0,
    });
    expect(byLine(all, "L-000002").facts).toContainEqual({ label: "Linked lines", value: "Refunded by L-000007 (RFD-000001)" });
    expect(byLine(all, "L-000008")).toMatchObject({
      sentence: "RFD-000001 failed after Stripe first reported it succeeded (expired_or_canceled_card), so the $2,760.00 credit is back.",
      facts: expect.arrayContaining([
        { label: "Caused by", value: "RFD-000001 · Refund, failed" },
        { label: "Linked lines", value: "Reverses L-000007" },
        { label: "Stripe", value: "re_test_1" },
      ]),
      balanceAfterCents: -276000,
    });
  });

  it("explains a short-rate cancellation (the insured asked): 90% of the pro-rata return on Jul 1, the 25% minimum on Feb 1", async () => {
    const insuredAsked = { basis: "short_rate" as const, reason: "Insured sold the business" };
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", ...insuredAsked, expectedNetCents: -248400, expectedRefundCents: 248400 }, brokerId, { stripe, email: false });
    expect(byLine(await traces("broker"), "L-000005")).toMatchObject({
      sentence:
        "General Liability was in force from Jan 1, 2027 to Jul 1, 2027, 181 days of a 365-day term, which earns $1,810.00 pro-rata. " +
        "The insured asked to cancel, so short-rate applies: 90% of the unused $1,840.00 comes back.",
      formula: "−90% × ($3,650.00 − $3,650.00 × 181 ÷ 365) = −$1,656.00",
    });
    const theirs = (await traces("policyholder")).find((t) => t.title === "General Liability, unused days returned")!;
    expect(theirs.sentence).toContain("You asked to cancel, so short-rate applies");

    await truncateAll(db);
    ({ brokerId } = await seedDemoPeople());
    ({ policyId } = await createScenarioPolicy(brokerId, { stripe: (stripe = fakeStripe()) }));
    await cancelPolicy(policyId, { cancelDate: "2027-02-01", ...insuredAsked, expectedNetCents: -426750, expectedRefundCents: 426750 }, brokerId, { stripe, email: false });
    expect(byLine(await traces("broker"), "L-000005")).toMatchObject({
      sentence:
        "General Liability was in force from Jan 1, 2027 to Feb 1, 2027, 31 days of a 365-day term. " +
        "The insured asked to cancel, so the minimum earned premium applies: 25% of the $3,650.00 charged is kept, and the other $2,737.50 comes back.",
      formula: "−($3,650.00 − 25% × $3,650.00) = −$2,737.50",
    });
  });
});

describe("traceStatement for the policyholder (Why this amount?)", () => {
  it("gives the same sentence and formula for L-000006 in plain words, with no IDs", async () => {
    await correctToFeb22();
    const plain = (await traces("policyholder"))[5];
    expect(plain).toEqual({
      lineId: expect.any(String),
      displayId: null,
      title: "Cyber Liability premium",
      amountCents: 156500,
      sentence: "Cyber Liability from Feb 22, 2027 to Jan 1, 2028 is 313 days of a 365-day term.",
      formula: "$1,825.00 × 313 ÷ 365 = $1,565.00",
      facts: [
        { label: "What happened", value: "A start date on your policy was corrected" },
        { label: "Effective", value: recorded("Feb 22, 2027") },
        { label: "Rated on revenue", value: "$2,500,000 ÷ $1,000 × $0.73 = $1,825.00" },
        { label: "Reason", value: "Start date was Feb 22 per signed application" },
      ],
      balanceBeforeCents: -153000,
      balanceAfterCents: 3500,
    });
  });

  it("never shows an internal ID or type name, on any line type", async () => {
    // Golden: Cyber corrected to Feb 22 ($35.00 unpaid), then cancelled Jul 1 = GL -184000, Cyber -92000, refund 272500.
    await correctToFeb22();
    await cancelPolicy(policyId, { cancelDate: "2027-07-01", reason: "Customer changed carrier", expectedNetCents: -276000, expectedRefundCents: 272500 }, brokerId, { stripe });
    stripe.settleRefund("re_test_1", "failed", "expired_or_canceled_card");
    await handleStripeEvent(stripeEvent("evt_refund_failed", "refund.failed", "re_test_1"), { stripe });
    const all = await traces("policyholder");

    expect(all.map((t) => t.title)).toEqual([
      "General Liability premium",
      "Your payment",
      "Cyber Liability premium",
      "Your payment",
      "Earlier Cyber Liability charge taken back",
      "Cyber Liability premium",
      "General Liability, unused days returned",
      "Cyber Liability, unused days returned",
      "Refund to you",
      "Refund did not go through",
    ]);
    for (const t of all) expect(JSON.stringify(t)).not.toMatch(INTERNAL);
    expect(all[8].sentence).toBe("$2,725.00 sent back to your card.");
    expect(all[9].sentence).toBe("The $2,725.00 refund to your card did not go through, so it is back as a credit on your policy.");
  });
});
