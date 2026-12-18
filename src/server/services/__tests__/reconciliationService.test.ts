// Service seam: real Postgres, fake Stripe. A missed webhook is a Stripe object that moved on while our
// row did not; reconciliation finds it and repairs it with the same apply functions the webhook uses.
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { handleStripeEvent, listIntegrationEvents } from "@/server/services/eventService";
import { startCardPayment } from "@/server/services/paymentService";
import { addCoverage, correctEffectiveDate, getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { reconcileWithStripe, repairFromStripe } from "@/server/services/reconciliationService";
import { refundCredit } from "@/server/services/refundService";
import { fakeStripe, stripeEvent } from "@/server/test/fakeStripe";

let brokerId: string;
let policyId: string;
let stripe: ReturnType<typeof fakeStripe>;
const workspace = async () => (await getPolicyWorkspace(policyId))!;

/** The policyholder pays in Checkout; `deliver: false` is a webhook Stripe never got through. */
async function payByCard({ deliver = true } = {}) {
  const ws = await workspace();
  const { paymentId } = await startCardPayment({ policyId, customerId: ws.customer.id }, { stripe, appUrl: "https://coverline.test" });
  const intent = stripe.pay([...stripe.sessions.keys()].at(-1)!);
  if (deliver) await handleStripeEvent(stripeEvent(`evt_${paymentId}`, "payment_intent.succeeded", intent.id), { stripe });
  return { paymentId, intent };
}

beforeEach(async () => {
  await truncateAll(db);
  const [broker] = await db
    .insert(users)
    .values({ email: "broker@coverline.test", passwordHash: await hash(DEMO_PASSWORD, 4), role: "broker", name: "Jordan Lee" })
    .returning();
  brokerId = broker.id;
  stripe = fakeStripe();
  ({ policyId } = await issuePolicy(
    { customer: { legalName: "Newco Robotics Inc.", email: "founder@newco.test" }, termStartDate: "2027-01-01", annualRevenueCents: DEMO_REVENUE_CENTS, includeCyber: false, expectedNetCents: 365000 },
    brokerId,
    { stripe },
  ));
});

describe("reconcile with Stripe", () => {
  it("a book where every webhook arrived ties out: Stripe collected = payment lines on the ledger", async () => {
    await payByCard();

    const report = await reconcileWithStripe({ stripe });

    expect(report.rows.map((r) => [r.displayId, r.coverline.status, r.stripe.status, r.issues])).toEqual([["PAY-000001", "succeeded", "succeeded", []]]);
    expect(report.totals).toEqual({ stripeCollectedCents: 365000, ledgerPaymentsCents: 365000, stripeRefundedCents: 0, ledgerRefundsCents: 0, stripeDisputedCents: 0, ledgerDisputesCents: 0 });
    expect(report.mismatched).toBe(0);
    const runs = (await listIntegrationEvents({ provider: "stripe", direction: "outbound" })).filter((e) => e.type === "GET reconciliation");
    expect(runs).toHaveLength(1); // every run is in the integration log
  });

  it("finds a payment whose webhook never came, and repair posts its payment line exactly once", async () => {
    const { paymentId } = await payByCard({ deliver: false });

    const before = await reconcileWithStripe({ stripe });
    expect(before.rows[0]).toMatchObject({ displayId: "PAY-000001", repairable: true, expectedLedgerCents: -365000, coverline: { status: "open", ledgerCents: 0 } });
    expect(before.rows[0].issues).toEqual(["Stripe says succeeded; Coverline says open.", "The ledger holds $0.00; Stripe's state means −$3,650.00."]);
    expect(before.totals).toMatchObject({ stripeCollectedCents: 365000, ledgerPaymentsCents: 0 });

    expect(await repairFromStripe("payment", paymentId, { stripe })).toEqual({ displayId: "PAY-000001", outcome: "processed" });
    expect(await repairFromStripe("payment", paymentId, { stripe })).toEqual({ displayId: "PAY-000001", outcome: "already_applied" });

    const after = await reconcileWithStripe({ stripe });
    expect(after.mismatched).toBe(0);
    expect((await workspace()).statement.filter((l) => l.type === "payment").map((l) => l.amountCents)).toEqual([-365000]);
    expect((await workspace()).balanceCents).toBe(0);
  });

  it("finds a refund that turned failed after it succeeded (card 5126) and repair gives the credit back", async () => {
    await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, brokerId);
    await payByCard();
    const cyber = (await workspace()).coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
    await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-03-08", reason: "Customer confirmed Mar 8", expectedNetCents: -3500 }, brokerId);
    await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe });
    const refund = (await workspace()).refunds[0];
    stripe.settleRefund(refund.stripeRefundId!, "failed", "expired_or_canceled_card"); // and refund.failed never arrives

    const before = await reconcileWithStripe({ stripe });
    const row = before.rows.find((r) => r.displayId === "RFD-000001")!;
    expect(row).toMatchObject({ repairable: true, expectedLedgerCents: 0, coverline: { status: "succeeded", ledgerCents: 3500 }, stripe: { status: "failed" } });
    expect(row.issues).toEqual(["Stripe says failed; Coverline says succeeded.", "The ledger holds $35.00; Stripe's state means $0.00."]);
    expect(before.totals).toMatchObject({ stripeRefundedCents: 0, ledgerRefundsCents: 3500 });

    expect(await repairFromStripe("refund", refund.id, { stripe })).toEqual({ displayId: "RFD-000001", outcome: "processed" });
    expect((await reconcileWithStripe({ stripe })).mismatched).toBe(0);
    expect((await workspace()).balanceCents).toBe(-3500); // the credit is back, ready to refund again
  });

  it("finds a dispute whose webhooks never came: Stripe withdrew $3,650.00, the ledger has nothing; repair posts the dispute line once", async () => {
    const { paymentId, intent } = await payByCard();
    const dispute = stripe.disputePayment(intent.id); // no charge.dispute.* event reached Coverline

    const report = await reconcileWithStripe({ stripe });
    const row = report.rows.find((r) => r.kind === "dispute")!;
    expect(row).toMatchObject({ id: paymentId, displayId: "PAY-000001", stripeId: dispute.id, coverline: { status: "not recorded", ledgerCents: 0 }, stripe: { status: "needs_response" }, expectedLedgerCents: 365000, repairable: true });
    expect(row.issues).toEqual(["Stripe says needs_response; Coverline says not recorded.", "The ledger holds $0.00; Stripe's state means $3,650.00."]);
    expect(report.totals).toMatchObject({ stripeDisputedCents: 365000, ledgerDisputesCents: 0 });

    expect(await repairFromStripe("dispute", paymentId, { stripe })).toEqual({ displayId: "PAY-000001", outcome: "processed" });
    expect(await repairFromStripe("dispute", paymentId, { stripe })).toEqual({ displayId: "PAY-000001", outcome: "already_applied" });

    const after = await reconcileWithStripe({ stripe });
    expect(after.mismatched).toBe(0);
    expect(after.totals).toMatchObject({ stripeDisputedCents: 365000, ledgerDisputesCents: 365000 });
    expect(after.rows.find((r) => r.kind === "dispute")!.repairable).toBe(false); // nothing left to repair
    expect((await workspace()).balanceCents).toBe(365000);
  });

  it("flags an amount Stripe disagrees with, and offers no repair for it", async () => {
    const { intent } = await payByCard();
    stripe.intents.set(intent.id, { ...intent, amount: 300000, amount_received: 300000 });

    const [row] = (await reconcileWithStripe({ stripe })).rows;
    expect(row.repairable).toBe(false);
    expect(row.issues).toEqual(["Stripe has $3,000.00; Coverline has $3,650.00.", "The ledger holds −$3,650.00; Stripe's state means −$3,000.00."]);
  });

  it("flags an object Stripe cannot find instead of failing the whole run", async () => {
    await payByCard();

    const [row] = (await reconcileWithStripe({ stripe: fakeStripe() })).rows; // a Stripe account that never saw it
    expect(row).toMatchObject({ repairable: false, stripe: { status: null } });
    expect(row.issues).toEqual(["Stripe did not answer: No such object: pi_test_1"]);
  });
});
