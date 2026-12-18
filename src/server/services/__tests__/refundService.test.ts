// Service seam: real Postgres (the Neon test branch), fake Stripe. Expected numbers from SPEC.
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { NotFoundError, PolicyChangedError, StripeUnavailableError } from "@/domain/errors";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { handleStripeEvent, listIntegrationEvents } from "@/server/services/eventService";
import { startCardPayment } from "@/server/services/paymentService";
import { addCoverage, correctEffectiveDate, getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { refundCredit, retryRefund } from "@/server/services/refundService";
import { fakeStripe, stripeEvent } from "@/server/test/fakeStripe";

let brokerId: string;
let policyId: string;
let stripe: ReturnType<typeof fakeStripe>;
const workspace = async () => (await getPolicyWorkspace(policyId))!;
const refundCalls = () => stripe.calls.filter((c) => c.method === "refunds.create");

// The debrief scenario: GL from Jan 1 2027 (T1), Cyber added from Mar 1 (T2), all paid by card
// (PAY-000001, $5,180.00), then Cyber corrected to Mar 8 (T3): a $35.00 credit.
beforeEach(async () => {
  await truncateAll(db);
  const [broker] = await db
    .insert(users)
    .values({ email: "broker@coverline.test", passwordHash: await hash(DEMO_PASSWORD, 4), role: "broker", name: "Jordan Lee" })
    .returning();
  brokerId = broker.id;
  stripe = fakeStripe();

  ({ policyId } = await issuePolicy(
    {
      customer: { legalName: "Newco Robotics Inc.", email: "founder@newco.test", city: "Oakland", state: "CA" },
      termStartDate: "2027-01-01", annualRevenueCents: DEMO_REVENUE_CENTS,
      includeCyber: false,
      expectedNetCents: 365000,
    },
    brokerId,
    { stripe },
  ));
  await addCoverage(policyId, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, brokerId);
  const { paymentId } = await startCardPayment({ policyId, customerId: (await workspace()).customer.id }, { stripe, appUrl: "https://coverline.test" });
  const intent = stripe.pay([...stripe.sessions.keys()][0]);
  await handleStripeEvent(stripeEvent(`evt_${paymentId}`, "payment_intent.succeeded", intent.id), { stripe });
  const cyber = (await workspace()).coverages.find((c) => c.code === "CYBER" && !c.supersededBy)!;
  await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-03-08", reason: "Customer confirmed Mar 8", expectedNetCents: -3500 }, brokerId);
});

describe("Refund credit", () => {
  it("sends the $35.00 credit back against PAY-000001; Stripe answers succeeded, so the refund line posts at once and the balance is $0.00", async () => {
    expect(await workspace()).toMatchObject({ balanceCents: -3500, refundableCreditCents: 3500 });
    // The button showed another amount: refuse, write nothing, call nobody.
    await expect(refundCredit(policyId, { expectedRefundCents: 3000 }, brokerId, { stripe })).rejects.toThrow(PolicyChangedError);
    expect(refundCalls()).toEqual([]);

    expect(await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe })).toEqual({
      refunds: [{ displayId: "RFD-000001", amountCents: 3500, status: "succeeded" }],
    });

    const ws = await workspace();
    const refundId = ws.refunds[0].id;
    expect(refundCalls()).toEqual([
      {
        method: "refunds.create",
        params: { payment_intent: "pi_test_1", amount: 3500, metadata: { refund_id: refundId } },
        options: { idempotencyKey: `RFD-000001:create:${refundId}` },
      },
    ]);
    expect(ws.refunds).toMatchObject([
      { displayId: "RFD-000001", paymentDisplayId: "PAY-000001", amountCents: 3500, status: "succeeded", stripeRefundId: "re_test_1", canRetry: false },
    ]);
    expect(ws.statement.at(-1)).toMatchObject({ displayId: "L-000006", type: "refund", amountCents: 3500, balanceCents: 0, description: "Refund RFD-000001" });
    expect(ws).toMatchObject({ balanceCents: 0, refundableCreditCents: 0 });
    expect((await listIntegrationEvents({ direction: "outbound" })).find((e) => e.type === "POST /v1/refunds")).toMatchObject({
      externalId: "re_test_1",
      outcome: "processed",
      link: { label: "RFD-000001" },
    });

    // Stripe's refund.created arrives after the action applied the same answer.
    expect(await handleStripeEvent(stripeEvent("evt_refund_created", "refund.created", "re_test_1"), { stripe })).toEqual({ status: 200, outcome: "already_applied" });
    expect((await workspace()).statement.filter((l) => l.type === "refund")).toHaveLength(1);
  });

  it("a refund that fails after it succeeded (card 5126) posts one refund reversal; Refund credit then sends RFD-000002 with a new key", async () => {
    await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe });
    stripe.settleRefund("re_test_1", "failed", "expired_or_canceled_card");

    expect(await handleStripeEvent(stripeEvent("evt_refund_failed", "refund.failed", "re_test_1"), { stripe })).toEqual({ status: 200, outcome: "processed" });
    // refund.updated reports the same failure: nothing more to post.
    expect(await handleStripeEvent(stripeEvent("evt_refund_updated", "refund.updated", "re_test_1"), { stripe })).toEqual({ status: 200, outcome: "already_applied" });

    let ws = await workspace();
    expect(ws.refunds).toMatchObject([{ displayId: "RFD-000001", status: "failed", failureReason: "expired_or_canceled_card", canRetry: false }]);
    expect(ws.statement.slice(-2).map((l) => [l.displayId, l.type, l.amountCents, l.balanceCents, l.reversedByDisplayId])).toEqual([
      ["L-000006", "refund", 3500, 0, "L-000007"],
      ["L-000007", "refund_reversal", -3500, -3500, null],
    ]);
    expect(ws.statement.at(-1)!.description).toBe("Refund RFD-000001 failed, so the credit is back");
    expect(ws).toMatchObject({ balanceCents: -3500, refundableCreditCents: 3500 });

    expect(await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe })).toEqual({
      refunds: [{ displayId: "RFD-000002", amountCents: 3500, status: "succeeded" }],
    });
    ws = await workspace();
    const [first, second] = refundCalls();
    expect(second.options).toEqual({ idempotencyKey: `RFD-000002:create:${ws.refunds[1].id}` });
    expect(second.options).not.toEqual(first.options);
    expect(ws.refunds[1]).toMatchObject({ paymentDisplayId: "PAY-000001", stripeRefundId: "re_test_2" });
    expect(ws).toMatchObject({ balanceCents: 0, refundableCreditCents: 0 });
  });

  it("with the whole credit already on its way back it refunds nothing; that refund failing before it succeeded posts nothing and the credit is refundable again", async () => {
    stripe.answerRefunds("pending"); // e.g. a refund to a bank account
    expect(await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe })).toEqual({
      refunds: [{ displayId: "RFD-000001", amountCents: 3500, status: "pending" }],
    });
    expect(await workspace()).toMatchObject({ balanceCents: -3500, refundableCreditCents: 0 });

    expect(await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe })).toEqual({ refunds: [] });
    expect(refundCalls()).toHaveLength(1);

    stripe.settleRefund("re_test_1", "failed", "declined");
    expect(await handleStripeEvent(stripeEvent("evt_refund_failed", "refund.failed", "re_test_1"), { stripe })).toEqual({ status: 200, outcome: "processed" });
    const ws = await workspace();
    expect(ws.refunds).toMatchObject([{ displayId: "RFD-000001", status: "failed", failureReason: "declined" }]);
    expect(ws.statement.filter((l) => l.type === "refund" || l.type === "refund_reversal")).toEqual([]);
    expect(ws).toMatchObject({ balanceCents: -3500, refundableCreditCents: 3500 });
  });
});

describe("Stripe refuses a refund", () => {
  it("e.g. the charge was already refunded in the dashboard: the refund fails with Stripe's message, posts nothing, and the credit is refundable again", async () => {
    stripe.answerRefunds("refused");
    expect(await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe })).toEqual({
      refunds: [{ displayId: "RFD-000001", amountCents: 3500, status: "failed" }],
    });

    const ws = await workspace();
    expect(ws.refunds).toMatchObject([{ status: "failed", stripeRefundId: null, failureReason: "Charge ch_test_1 has already been refunded.", canRetry: false }]);
    expect(ws.statement.filter((l) => l.type === "refund" || l.type === "refund_reversal")).toEqual([]);
    expect(ws).toMatchObject({ balanceCents: -3500, refundableCreditCents: 3500 }); // not held back by a refund that can never happen
    await expect(retryRefund(ws.refunds[0].id, { stripe })).rejects.toThrow(NotFoundError); // the same request would be refused again

    stripe.answerRefunds("succeeded");
    expect(await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe })).toEqual({
      refunds: [{ displayId: "RFD-000002", amountCents: 3500, status: "succeeded" }],
    });
    expect(await workspace()).toMatchObject({ balanceCents: 0, refundableCreditCents: 0 });
  });
});

describe("Retry refund", () => {
  it("when Stripe does not answer, the refund stays pending with the error; Retry refund resends the same request with the same key", async () => {
    stripe.answerRefunds("down");
    expect(await refundCredit(policyId, { expectedRefundCents: 3500 }, brokerId, { stripe })).toEqual({
      refunds: [{ displayId: "RFD-000001", amountCents: 3500, status: "pending" }],
    });
    let ws = await workspace();
    const refundId = ws.refunds[0].id;
    expect(ws.refunds).toMatchObject([{ status: "pending", stripeRefundId: null, failureReason: "Stripe is unreachable", canRetry: true }]);
    expect(ws).toMatchObject({ balanceCents: -3500, refundableCreditCents: 0 }); // never refunded twice
    expect((await listIntegrationEvents({ direction: "outbound" })).find((e) => e.type === "POST /v1/refunds")).toMatchObject({
      externalId: `RFD-000001:create:${refundId}`,
      outcome: "error",
      link: { label: "RFD-000001" },
    });

    // Still no answer: the broker is told so, and the refund keeps waiting.
    await expect(retryRefund(refundId, { stripe })).rejects.toThrow(StripeUnavailableError);
    stripe.answerRefunds("succeeded");
    expect(await retryRefund(refundId, { stripe })).toEqual({ policyId, status: "succeeded" });
    const [first, ...retries] = refundCalls();
    expect(retries).toEqual([first, first]); // same parameters, same key
    ws = await workspace();
    expect(ws.refunds).toMatchObject([{ status: "succeeded", stripeRefundId: "re_test_1", failureReason: null, canRetry: false }]);
    expect(ws.balanceCents).toBe(0);

    // Stripe answered, so there is nothing to retry.
    await expect(retryRefund(refundId, { stripe })).rejects.toThrow(NotFoundError);
  });
});
