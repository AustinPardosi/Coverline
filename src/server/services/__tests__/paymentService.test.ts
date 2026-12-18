// Service seam: card payments and the Stripe webhook pipeline, on the Neon test branch with a fake Stripe.
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { NotFoundError, NothingToPayError, StripeUnavailableError } from "@/domain/errors";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import type { StripePaymentIntent } from "@/server/integrations/stripe";
import { handleStripeEvent, listIntegrationEvents, replayEvent } from "@/server/services/eventService";
import { acceptDispute, cancelPendingPayment, getReturnedPayment, startBankPayment, startCardPayment, submitDisputeEvidence } from "@/server/services/paymentService";
import { getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { fakeStripe, stripeEvent } from "@/server/test/fakeStripe";

const APP_URL = "https://coverline.test";
let policyId: string;
let customerId: string;

beforeEach(async () => {
  await truncateAll(db);
  const [broker] = await db
    .insert(users)
    .values({ email: "broker@coverline.test", passwordHash: await hash(DEMO_PASSWORD, 4), role: "broker", name: "Jordan Lee" })
    .returning();
  const customer = { legalName: "Newco Robotics Inc.", email: "founder@newco.test" };
  ({ policyId } = await issuePolicy({ customer, termStartDate: "2027-01-01", annualRevenueCents: DEMO_REVENUE_CENTS, includeCyber: false, expectedNetCents: 365000 }, broker.id, { stripe: fakeStripe() }));
  customerId = (await getPolicyWorkspace(policyId))!.customer.id;
});

/** The policyholder clicks "Pay by card". */
async function checkout(stripe = fakeStripe()) {
  const { paymentId, url } = await startCardPayment({ policyId, customerId }, { stripe, appUrl: APP_URL });
  return { stripe, paymentId, url, sessionId: [...stripe.sessions.keys()].at(-1)! };
}

const workspace = async () => (await getPolicyWorkspace(policyId))!;
const paymentLines = async () => (await workspace()).statement.filter((r) => r.type === "payment");
const inbound = async () =>
  (await listIntegrationEvents()).filter((e) => e.direction === "inbound").map((e) => [e.externalId, e.outcome, e.deliveryCount]);

describe("startCardPayment", () => {
  it("writes an open payment for the payable amount, then opens a Checkout Session exactly as specified", async () => {
    const { stripe, paymentId, url } = await checkout();

    expect((await workspace()).payments).toMatchObject([
      { id: paymentId, displayId: "PAY-000001", amountCents: 365000, method: "card", status: "open", stripeCheckoutSessionId: "cs_test_1" },
    ]);
    expect(stripe.calls).toEqual([
      {
        method: "checkout.sessions.create",
        params: {
          mode: "payment",
          allowed_payment_method_types: ["card"],
          adaptive_pricing: { enabled: false },
          customer: "cus_test_1",
          line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: 365000, product_data: { name: "Premium for CVL-2027-000001" } } }],
          payment_intent_data: { metadata: { payment_id: paymentId } },
          metadata: { payment_id: paymentId },
          success_url: `${APP_URL}/account/payments/return?payment=${paymentId}`,
          cancel_url: `${APP_URL}/account/policies/${policyId}`,
        },
        options: { idempotencyKey: `PAY-000001:create:${paymentId}` },
      },
    ]);
    expect(url).toBe("https://checkout.stripe.test/cs_test_1");
    expect(await listIntegrationEvents()).toContainEqual(
      expect.objectContaining({ direction: "outbound", type: "POST /v1/checkout/sessions", externalId: "cs_test_1", outcome: "processed", paymentId }),
    );
  });

  it("every click is a new payment row with a fresh session and its own key", async () => {
    const stripe = fakeStripe();
    await checkout(stripe);
    await checkout(stripe);

    expect((await workspace()).payments.map((p) => [p.displayId, p.status, p.stripeCheckoutSessionId])).toEqual([
      ["PAY-000001", "open", "cs_test_1"],
      ["PAY-000002", "open", "cs_test_2"],
    ]);
    const keys = stripe.calls.map((c) => (c.options as { idempotencyKey: string }).idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it("refuses a policy that belongs to another customer", async () => {
    const stranger = "00000000-0000-0000-0000-000000000000";
    await expect(startCardPayment({ policyId, customerId: stranger }, { stripe: fakeStripe(), appUrl: APP_URL })).rejects.toThrow(NotFoundError);
  });
});

describe("handleStripeEvent", () => {
  it("payment_intent.succeeded: payment found through metadata, one payment line, balance $0.00", async () => {
    const { stripe, paymentId, sessionId } = await checkout();
    const intent = stripe.pay(sessionId);
    expect((await workspace()).payments[0].stripePaymentIntentId).toBeNull(); // Checkout makes the PaymentIntent later

    expect(await handleStripeEvent(stripeEvent("evt_1", "payment_intent.succeeded", intent.id), { stripe })).toEqual({ status: 200, outcome: "processed" });

    const ws = await workspace();
    expect(ws.payments[0]).toMatchObject({ id: paymentId, status: "succeeded", stripePaymentIntentId: intent.id });
    expect(ws.balanceCents).toBe(0);
    expect(await paymentLines()).toMatchObject([{ amountCents: -365000, balanceCents: 0, paymentId, description: "Payment PAY-000001 by card" }]);
    expect(await listIntegrationEvents()).toContainEqual(expect.objectContaining({ externalId: "evt_1", type: "payment_intent.succeeded", paymentId }));
  });

  it("the same event delivered twice: one payment line, delivery_count 2", async () => {
    const { stripe, sessionId } = await checkout();
    const event = stripeEvent("evt_1", "payment_intent.succeeded", stripe.pay(sessionId).id);

    await handleStripeEvent(event, { stripe });
    expect(await handleStripeEvent(event, { stripe })).toEqual({ status: 200, outcome: "processed", duplicate: true });

    expect(await paymentLines()).toHaveLength(1);
    expect(await inbound()).toEqual([["evt_1", "processed", 2]]);
  });

  it("an error rolls back and is stored as error with a 500; Stripe's retry processes it", async () => {
    const { stripe, sessionId } = await checkout();
    const event = stripeEvent("evt_1", "payment_intent.succeeded", stripe.pay(sessionId).id);
    const retrieve = stripe.paymentIntents.retrieve;
    stripe.paymentIntents.retrieve = async () => {
      throw new Error("Stripe timed out");
    };

    expect(await handleStripeEvent(event, { stripe })).toEqual({ status: 500, outcome: "error" });
    expect(await listIntegrationEvents()).toContainEqual(expect.objectContaining({ externalId: "evt_1", outcome: "error", error: "Stripe timed out" }));
    expect((await workspace()).balanceCents).toBe(365000);

    stripe.paymentIntents.retrieve = retrieve;
    expect(await handleStripeEvent(event, { stripe })).toEqual({ status: 200, outcome: "processed" });
    expect(await inbound()).toEqual([["evt_1", "processed", 2]]);
    expect((await workspace()).balanceCents).toBe(0);
  });

  it("an amount that does not match the payment is an error, not a silent fix", async () => {
    const { stripe, sessionId } = await checkout();
    const intent = stripe.pay(sessionId, "succeeded", { amount: 100, amount_received: 100 });

    expect(await handleStripeEvent(stripeEvent("evt_1", "payment_intent.succeeded", intent.id), { stripe })).toEqual({ status: 500, outcome: "error" });
    expect((await workspace()).payments[0].status).toBe("open");
    expect(await paymentLines()).toEqual([]);
  });

  it("ignored_stale: a processing PaymentIntent after the payment succeeded changes nothing", async () => {
    const { stripe, sessionId } = await checkout();
    const intent = stripe.pay(sessionId);
    await handleStripeEvent(stripeEvent("evt_1", "payment_intent.succeeded", intent.id), { stripe });
    stripe.intents.set(intent.id, { ...intent, status: "processing" });

    expect(await handleStripeEvent(stripeEvent("evt_2", "payment_intent.processing", intent.id), { stripe })).toEqual({ status: 200, outcome: "ignored_stale" });
    expect((await workspace()).payments[0].status).toBe("succeeded");
    expect(await paymentLines()).toHaveLength(1);
  });

  it("ignored_unknown with a 200: a PaymentIntent for a payment this database does not have", async () => {
    const stripe = fakeStripe();
    const other: StripePaymentIntent = { id: "pi_elsewhere", status: "succeeded", amount: 100, amount_received: 100, currency: "usd", metadata: { payment_id: "00000000-0000-0000-0000-000000000000" }, last_payment_error: null };
    stripe.intents.set(other.id, other);
    stripe.intents.set("pi_no_metadata", { ...other, id: "pi_no_metadata", metadata: {} });

    expect(await handleStripeEvent(stripeEvent("evt_1", "payment_intent.succeeded", "pi_elsewhere"), { stripe })).toEqual({ status: 200, outcome: "ignored_unknown" });
    expect(await handleStripeEvent(stripeEvent("evt_2", "payment_intent.succeeded", "pi_no_metadata"), { stripe })).toEqual({ status: 200, outcome: "ignored_unknown" });
  });

  it("ignored_type for an event Coverline does not handle", async () => {
    expect(await handleStripeEvent(stripeEvent("evt_1", "customer.created", "cus_1"), { stripe: fakeStripe() })).toEqual({ status: 200, outcome: "ignored_type" });
    expect(await inbound()).toEqual([["evt_1", "ignored_type", 1]]);
  });

  it("checkout.session.completed saves the PaymentIntent ID; the PaymentIntent's own event posts the line", async () => {
    const { stripe, sessionId } = await checkout();
    const intent = stripe.pay(sessionId);

    expect(await handleStripeEvent(stripeEvent("evt_1", "checkout.session.completed", sessionId), { stripe })).toEqual({ status: 200, outcome: "processed" });
    expect((await workspace()).payments[0]).toMatchObject({ status: "open", stripePaymentIntentId: intent.id });

    await handleStripeEvent(stripeEvent("evt_2", "payment_intent.succeeded", intent.id), { stripe });
    expect((await workspace()).balanceCents).toBe(0);
  });

  it("checkout.session.expired cancels the open payment", async () => {
    const { stripe, sessionId } = await checkout();
    stripe.sessions.set(sessionId, { ...stripe.sessions.get(sessionId)!, status: "expired" });

    expect(await handleStripeEvent(stripeEvent("evt_1", "checkout.session.expired", sessionId), { stripe })).toEqual({ status: 200, outcome: "processed" });
    expect((await workspace()).payments[0].status).toBe("canceled");
  });

  it("payment_failed records Stripe's reason; a later success on the same PaymentIntent wins", async () => {
    const { stripe, sessionId } = await checkout();
    const declined = { code: "card_declined", message: "Your card has insufficient funds." } as StripePaymentIntent["last_payment_error"];
    const intent = stripe.pay(sessionId, "requires_payment_method", { last_payment_error: declined });

    await handleStripeEvent(stripeEvent("evt_1", "payment_intent.payment_failed", intent.id), { stripe });
    expect((await workspace()).payments[0]).toMatchObject({ status: "failed", failureCode: "card_declined", failureMessage: "Your card has insufficient funds." });
    expect((await workspace()).balanceCents).toBe(365000);

    stripe.intents.set(intent.id, { ...intent, status: "succeeded", amount_received: 365000, last_payment_error: null });
    expect(await handleStripeEvent(stripeEvent("evt_2", "payment_intent.succeeded", intent.id), { stripe })).toEqual({ status: 200, outcome: "processed" });
    expect((await workspace()).payments[0].status).toBe("succeeded");
    expect((await workspace()).balanceCents).toBe(0);
  });

  it("processing makes the payment pending: nothing payable now, so another card payment is refused", async () => {
    const { stripe, sessionId } = await checkout();
    const intent = stripe.pay(sessionId, "processing");

    await handleStripeEvent(stripeEvent("evt_1", "payment_intent.processing", intent.id), { stripe });
    const ws = await workspace();
    expect(ws.payments[0].status).toBe("pending");
    expect([ws.balanceCents, ws.payableNowCents]).toEqual([365000, 0]);
    await expect(checkout(stripe)).rejects.toThrow(NothingToPayError);
  });

  it("payment_intent.canceled cancels a pending payment", async () => {
    const { stripe, sessionId } = await checkout();
    const intent = stripe.pay(sessionId, "processing");
    await handleStripeEvent(stripeEvent("evt_1", "payment_intent.processing", intent.id), { stripe });
    stripe.intents.set(intent.id, { ...intent, status: "canceled" });

    expect(await handleStripeEvent(stripeEvent("evt_2", "payment_intent.canceled", intent.id), { stripe })).toEqual({ status: 200, outcome: "processed" });
    expect((await workspace()).payments[0].status).toBe("canceled");
  });
});

const REQUEST = { ipAddress: "203.0.113.7", userAgent: "Mozilla/5.0 (Coverline test)" };

/** The policyholder clicks "Pay by bank (test)" with one of the test outcomes. */
async function payByBank(testOutcome: "success" | "processing" | "insufficient_funds", stripe = fakeStripe()) {
  const { paymentId, status } = await startBankPayment({ policyId, customerId, testOutcome }, { stripe, request: REQUEST });
  return { stripe, paymentId, status, intentId: [...stripe.intents.keys()].at(-1)! };
}

describe("card disputes: the card issuer takes a payment back", () => {
  /** PAY-000001 paid by card in full ($3,650.00), balance $0.00. */
  async function paid() {
    const { stripe, paymentId, sessionId } = await checkout();
    const intent = stripe.pay(sessionId);
    await handleStripeEvent(stripeEvent("evt_paid", "payment_intent.succeeded", intent.id), { stripe });
    return { stripe, paymentId, intentId: intent.id };
  }
  const disputeLines = async () => (await workspace()).statement.filter((r) => r.type === "dispute" || r.type === "dispute_reversal");

  it("funds withdrawn: +$3,650.00 dispute line, $3,650.00 due again, the payment marked disputed and no longer refundable", async () => {
    const { stripe, paymentId, intentId } = await paid();
    const dispute = stripe.disputePayment(intentId);

    expect(await handleStripeEvent(stripeEvent("evt_d1", "charge.dispute.funds_withdrawn", dispute.id), { stripe })).toEqual({ status: 200, outcome: "processed" });

    const ws = await workspace();
    expect(ws.balanceCents).toBe(365000);
    expect(ws.payments[0]).toMatchObject({ id: paymentId, status: "succeeded", stripeDisputeId: dispute.id, disputeStatus: "needs_response", disputeReason: "fraudulent", refundable: false });
    expect(await disputeLines()).toMatchObject([
      { displayId: "L-000003", type: "dispute", amountCents: 365000, balanceCents: 365000, paymentId, description: "Payment PAY-000001 disputed by the cardholder (fraudulent), so it is due again" },
    ]);
    expect(await listIntegrationEvents()).toContainEqual(expect.objectContaining({ externalId: "evt_d1", outcome: "processed", paymentId }));
  });

  it("created and funds_withdrawn both arrive: one dispute line; the second finds it already applied", async () => {
    const { stripe, intentId } = await paid();
    const dispute = stripe.disputePayment(intentId);

    await handleStripeEvent(stripeEvent("evt_d1", "charge.dispute.created", dispute.id), { stripe });
    expect(await handleStripeEvent(stripeEvent("evt_d2", "charge.dispute.funds_withdrawn", dispute.id), { stripe })).toEqual({ status: 200, outcome: "already_applied" });

    expect(await disputeLines()).toHaveLength(1);
  });

  it("won: the funds come back as the mirror −$3,650.00 dispute reversal, balance $0.00, whichever event arrives first", async () => {
    const { stripe, intentId } = await paid();
    const dispute = stripe.disputePayment(intentId);
    await handleStripeEvent(stripeEvent("evt_d1", "charge.dispute.created", dispute.id), { stripe });
    stripe.disputePayment(intentId, { status: "won" });

    await handleStripeEvent(stripeEvent("evt_d2", "charge.dispute.closed", dispute.id), { stripe }); // before funds_reinstated
    expect(await handleStripeEvent(stripeEvent("evt_d3", "charge.dispute.funds_reinstated", dispute.id), { stripe })).toEqual({ status: 200, outcome: "already_applied" });

    const ws = await workspace();
    expect(ws.balanceCents).toBe(0);
    expect(ws.payments[0].disputeStatus).toBe("won");
    const [line, reversal] = await disputeLines();
    expect(reversal).toMatchObject({ displayId: "L-000004", type: "dispute_reversal", amountCents: -365000, reversesEntryId: line.id, description: "Dispute on PAY-000001 won, so the payment counts again" });
    expect(line.reversedByDisplayId).toBe("L-000004");
  });

  it("an inquiry withdraws nothing: the status is recorded and no line posts", async () => {
    const { stripe, intentId } = await paid();
    const dispute = stripe.disputePayment(intentId, { status: "warning_needs_response" });

    expect(await handleStripeEvent(stripeEvent("evt_d1", "charge.dispute.created", dispute.id), { stripe })).toEqual({ status: 200, outcome: "processed" });

    expect((await workspace()).payments[0]).toMatchObject({ disputeStatus: "warning_needs_response", refundable: true });
    expect(await disputeLines()).toEqual([]);
  });

  it("Submit evidence sends the broker's text to Stripe with submit: true and the payment's own key; the dispute is under review", async () => {
    const { stripe, paymentId, intentId } = await paid();
    const dispute = stripe.disputePayment(intentId);
    await handleStripeEvent(stripeEvent("evt_d1", "charge.dispute.funds_withdrawn", dispute.id), { stripe });

    await submitDisputeEvidence(paymentId, { text: "Policy CVL-2027-000001 was issued and is in force; declarations DOC-000001." }, { stripe });

    expect(stripe.calls.at(-1)).toEqual({
      method: "disputes.update",
      params: { id: dispute.id, evidence: { uncategorized_text: "Policy CVL-2027-000001 was issued and is in force; declarations DOC-000001." }, submit: true },
      options: { idempotencyKey: expect.stringMatching(new RegExp(`^PAY-000001:dispute-evidence-\\w+:${paymentId}$`)) },
    });
    expect((await workspace()).payments[0].disputeStatus).toBe("under_review");
    expect(await listIntegrationEvents({ direction: "outbound" })).toContainEqual(
      expect.objectContaining({ type: "POST /v1/disputes/:id", externalId: expect.stringMatching(/^PAY-000001:dispute-evidence-/), outcome: "processed", paymentId }),
    );
  });

  it("a retry of the same evidence reuses its key; edited evidence is a new attempt with a new key", async () => {
    const { stripe, paymentId, intentId } = await paid();
    const dispute = stripe.disputePayment(intentId);
    await handleStripeEvent(stripeEvent("evt_d1", "charge.dispute.funds_withdrawn", dispute.id), { stripe });
    const keys: (string | undefined)[] = [];
    const update = stripe.disputes.update;
    stripe.disputes.update = async (_id, _params, options) => {
      keys.push(options.idempotencyKey); // Stripe never answers
      throw new Error("Stripe is unreachable");
    };
    await expect(submitDisputeEvidence(paymentId, { text: "First draft" }, { stripe })).rejects.toThrow(StripeUnavailableError);
    await expect(submitDisputeEvidence(paymentId, { text: "First draft" }, { stripe })).rejects.toThrow(StripeUnavailableError);
    stripe.disputes.update = update;
    await submitDisputeEvidence(paymentId, { text: "Edited: the declarations were emailed at issue" }, { stripe });
    keys.push((stripe.calls.at(-1)!.options as { idempotencyKey?: string }).idempotencyKey);

    expect(keys[1]).toBe(keys[0]); // the same evidence again: a retry
    expect(keys[2]).not.toBe(keys[0]); // other evidence: a new attempt
  });

  it("Accept closes the dispute in Stripe as lost: the dispute line stays and the $3,650.00 stays due", async () => {
    const { stripe, paymentId, intentId } = await paid();
    const dispute = stripe.disputePayment(intentId);
    await handleStripeEvent(stripeEvent("evt_d1", "charge.dispute.funds_withdrawn", dispute.id), { stripe });

    await acceptDispute(paymentId, { stripe });

    expect(stripe.calls.at(-1)).toMatchObject({ method: "disputes.close", params: { id: dispute.id }, options: { idempotencyKey: `PAY-000001:dispute-close:${paymentId}` } });
    const ws = await workspace();
    expect(ws.payments[0].disputeStatus).toBe("lost");
    expect(ws.balanceCents).toBe(365000);
  });

  it("refuses evidence or accepting when the payment has no dispute waiting for a response", async () => {
    const { stripe, paymentId } = await paid();
    await expect(submitDisputeEvidence(paymentId, { text: "Evidence" }, { stripe })).rejects.toThrow(NotFoundError);
    await expect(acceptDispute(paymentId, { stripe })).rejects.toThrow(NotFoundError);
  });

  it("a dispute on a payment this database does not have is ignored_unknown with a 200", async () => {
    const stripe = fakeStripe();
    const intent = await stripe.paymentIntents.create({ amount: 1000, currency: "usd", payment_method: "pm_card_visa" }, {});
    const dispute = stripe.disputePayment(intent.id);

    expect(await handleStripeEvent(stripeEvent("evt_d1", "charge.dispute.created", dispute.id), { stripe })).toEqual({ status: 200, outcome: "ignored_unknown" });
  });
});

describe("startBankPayment", () => {
  it("creates and confirms a PaymentIntent exactly as specified and applies Stripe's answer at once: pending", async () => {
    const { stripe, paymentId, status } = await payByBank("processing");

    expect(status).toBe("pending");
    expect(stripe.calls).toEqual([
      {
        method: "paymentIntents.create",
        params: {
          amount: 365000,
          currency: "usd",
          allowed_payment_method_types: ["us_bank_account"],
          payment_method: "pm_usBankAccount_processing",
          confirm: true,
          mandate_data: { customer_acceptance: { type: "online", online: { ip_address: "203.0.113.7", user_agent: "Mozilla/5.0 (Coverline test)" } } },
          customer: "cus_test_1",
          metadata: { payment_id: paymentId },
        },
        options: { idempotencyKey: `PAY-000001:create:${paymentId}` },
      },
    ]);
    const ws = await workspace();
    expect(ws.payments).toMatchObject([{ id: paymentId, method: "us_bank_account", status: "pending", amountCents: 365000, stripePaymentIntentId: "pi_test_1" }]);
    expect([ws.balanceCents, ws.payableNowCents]).toEqual([365000, 0]);
    expect(await listIntegrationEvents()).toContainEqual(
      expect.objectContaining({ direction: "outbound", type: "POST /v1/payment_intents", externalId: "pi_test_1", outcome: "processed", paymentId }),
    );
    await expect(payByBank("success", stripe)).rejects.toThrow(NothingToPayError); // the pending payment covers it
  });

  it("succeeds later by webhook: the processing event is already applied, the success posts one line by bank", async () => {
    const { stripe, intentId } = await payByBank("success");
    expect((stripe.calls[0].params as { payment_method: string }).payment_method).toBe("pm_usBankAccount_success");

    expect(await handleStripeEvent(stripeEvent("evt_1", "payment_intent.processing", intentId), { stripe })).toEqual({ status: 200, outcome: "already_applied" });
    stripe.intents.set(intentId, { ...stripe.intents.get(intentId)!, status: "succeeded", amount_received: 365000 });
    expect(await handleStripeEvent(stripeEvent("evt_2", "payment_intent.succeeded", intentId), { stripe })).toEqual({ status: 200, outcome: "processed" });

    expect(await paymentLines()).toMatchObject([{ amountCents: -365000, balanceCents: 0, description: "Payment PAY-000001 by bank" }]);
  });

  it("insufficient funds: fails later with Stripe's reason, the amount stays due and can be paid again", async () => {
    const { stripe, intentId } = await payByBank("insufficient_funds");
    expect((stripe.calls[0].params as { payment_method: string }).payment_method).toBe("pm_usBankAccount_insufficientFunds");
    const reason = { code: "insufficient_funds", message: "The account has insufficient funds." } as StripePaymentIntent["last_payment_error"];
    stripe.intents.set(intentId, { ...stripe.intents.get(intentId)!, status: "requires_payment_method", last_payment_error: reason });

    await handleStripeEvent(stripeEvent("evt_1", "payment_intent.payment_failed", intentId), { stripe });

    const ws = await workspace();
    expect(ws.payments[0]).toMatchObject({ status: "failed", failureCode: "insufficient_funds", failureMessage: "The account has insufficient funds." });
    expect([ws.balanceCents, ws.payableNowCents]).toEqual([365000, 365000]);
    expect((await payByBank("success", stripe)).status).toBe("pending");
  });

  it("Stripe does not answer: the payment stays open, so a late webhook can still settle it", async () => {
    const stripe = fakeStripe();
    stripe.paymentIntents.create = async () => {
      throw new Error("Stripe timed out");
    };

    await expect(payByBank("success", stripe)).rejects.toThrow(StripeUnavailableError);
    const [payment] = (await workspace()).payments;
    expect(payment.status).toBe("open");
    expect(await listIntegrationEvents()).toContainEqual(
      expect.objectContaining({ type: "POST /v1/payment_intents", externalId: `PAY-000001:create:${payment.id}`, outcome: "error", error: "Stripe timed out" }),
    );
  });
});

describe("cancelPendingPayment", () => {
  it("cancels the PaymentIntent in Stripe and applies the answer: canceled and payable again; the webhook finds it applied", async () => {
    const { stripe, paymentId, intentId } = await payByBank("processing");

    await cancelPendingPayment(paymentId, { stripe });

    expect(stripe.calls.at(-1)).toEqual({ method: "paymentIntents.cancel", params: { id: intentId }, options: { idempotencyKey: `PAY-000001:cancel:${paymentId}` } });
    const ws = await workspace();
    expect(ws.payments[0].status).toBe("canceled");
    expect(ws.payableNowCents).toBe(365000);
    expect(await listIntegrationEvents()).toContainEqual(expect.objectContaining({ type: "POST /v1/payment_intents/:id/cancel", externalId: `PAY-000001:cancel:${paymentId}`, outcome: "processed", paymentId }));
    expect(await handleStripeEvent(stripeEvent("evt_1", "payment_intent.canceled", intentId), { stripe })).toEqual({ status: 200, outcome: "already_applied" });
    expect(await listIntegrationEvents()).toContainEqual(expect.objectContaining({ type: "POST /v1/payment_intents", externalId: intentId, deliveryCount: 1 }));
  });

  it("a debit Stripe will no longer cancel says so with Stripe's reason, not 'try again', and stays pending for its webhook", async () => {
    const { stripe, paymentId } = await payByBank("insufficient_funds");
    stripe.refuseCancels();

    await expect(cancelPendingPayment(paymentId, { stripe })).rejects.toThrow(
      "Stripe refused to cancel PAY-000001: You cannot cancel this PaymentIntent because the debit is being processed. It stays pending until the bank answers.",
    );
    expect((await workspace()).payments[0].status).toBe("pending");
    expect(await listIntegrationEvents()).toContainEqual(
      expect.objectContaining({ type: "POST /v1/payment_intents/:id/cancel", outcome: "error", error: "[req_test_1] You cannot cancel this PaymentIntent because the debit is being processed." }),
    );
  });

  it("refuses a payment that is not pending", async () => {
    const { stripe, paymentId } = await checkout();
    await expect(cancelPendingPayment(paymentId, { stripe })).rejects.toThrow(NotFoundError);
    expect((await workspace()).payments[0].status).toBe("open");
  });
});

describe("getReturnedPayment: the page Checkout sends the policyholder back to", () => {
  it("a paid Checkout is recorded at once, without waiting for the webhook; the webhook then finds it done", async () => {
    const { stripe, paymentId, sessionId } = await checkout();
    const intent = stripe.pay(sessionId); // no webhook has arrived yet

    const row = await getReturnedPayment(paymentId, customerId, { stripe });

    expect(row?.payment).toMatchObject({ status: "succeeded", stripePaymentIntentId: intent.id });
    expect(await paymentLines()).toMatchObject([{ amountCents: -365000, balanceCents: 0, paymentId }]);
    expect(await handleStripeEvent(stripeEvent("evt_1", "payment_intent.succeeded", intent.id), { stripe })).toEqual({ status: 200, outcome: "already_applied" });
    expect(await listIntegrationEvents()).toContainEqual(expect.objectContaining({ type: "GET return page", externalId: `return:${paymentId}`, outcome: "processed", paymentId }));
  });

  it("refreshing the page reads Stripe again but logs one row and posts one line", async () => {
    const { stripe, paymentId } = await checkout(); // Checkout not finished yet: the session is still open
    await getReturnedPayment(paymentId, customerId, { stripe });
    await getReturnedPayment(paymentId, customerId, { stripe });

    expect((await workspace()).payments[0].status).toBe("open");
    expect(await listIntegrationEvents()).toContainEqual(expect.objectContaining({ type: "GET return page", deliveryCount: 2 }));
    expect(await paymentLines()).toEqual([]);
  });

  it("Stripe not answering leaves the payment open for the webhook, and the page still shows", async () => {
    const { paymentId } = await checkout();

    const row = await getReturnedPayment(paymentId, customerId, { stripe: fakeStripe() }); // a Stripe that never saw the session

    expect(row?.payment.status).toBe("open");
    expect(await listIntegrationEvents()).toContainEqual(expect.objectContaining({ type: "GET return page", outcome: "error", paymentId }));
  });

  it("another customer's payment is not shown and Stripe is not asked", async () => {
    const { stripe, paymentId } = await checkout();

    expect(await getReturnedPayment(paymentId, "00000000-0000-4000-8000-000000000000", { stripe })).toBeNull();
    expect((await listIntegrationEvents()).filter((e) => e.type === "GET return page")).toEqual([]);
  });
});

describe("integration log", () => {
  it("Replay runs a stored event through the handler again: the delivery count goes up, the statement does not change", async () => {
    const { stripe, sessionId } = await checkout();
    await handleStripeEvent(stripeEvent("evt_1", "payment_intent.succeeded", stripe.pay(sessionId).id), { stripe });
    const before = (await workspace()).statement;
    const [event] = await listIntegrationEvents({ direction: "inbound" });

    expect(await replayEvent(event.id, { stripe })).toEqual({ status: 200, outcome: "processed", duplicate: true });

    expect((await workspace()).statement).toEqual(before);
    expect(await inbound()).toEqual([["evt_1", "processed", 2]]);
  });

  it("Replay of an event stored as error processes it, as Stripe's retry would", async () => {
    const { stripe, sessionId } = await checkout();
    const event = stripeEvent("evt_1", "payment_intent.succeeded", stripe.pay(sessionId).id);
    const retrieve = stripe.paymentIntents.retrieve;
    stripe.paymentIntents.retrieve = async () => {
      throw new Error("Stripe timed out");
    };
    await handleStripeEvent(event, { stripe });
    stripe.paymentIntents.retrieve = retrieve;
    const [stored] = await listIntegrationEvents({ outcome: "error" });

    expect(await replayEvent(stored.id, { stripe })).toEqual({ status: 200, outcome: "processed" });
    expect((await workspace()).balanceCents).toBe(0);
  });

  it("Replay is only for inbound events", async () => {
    await checkout();
    const [outbound] = await listIntegrationEvents({ direction: "outbound" });
    await expect(replayEvent(outbound.id, { stripe: fakeStripe() })).rejects.toThrow(NotFoundError);
  });

  it("filters by provider, direction and outcome, and names the linked payment", async () => {
    const { stripe, sessionId } = await checkout();
    await handleStripeEvent(stripeEvent("evt_1", "payment_intent.succeeded", stripe.pay(sessionId).id), { stripe });
    await handleStripeEvent(stripeEvent("evt_2", "customer.created", "cus_1"), { stripe });

    expect((await listIntegrationEvents({ provider: "stripe", direction: "inbound" })).map((e) => e.externalId).sort()).toEqual(["evt_1", "evt_2"]);
    expect((await listIntegrationEvents({ outcome: "ignored_type" })).map((e) => e.externalId)).toEqual(["evt_2"]);
    expect(await listIntegrationEvents({ provider: "mailtrap" })).toEqual([]);
    const [paid] = await listIntegrationEvents({ direction: "inbound", outcome: "processed" });
    expect(paid).toMatchObject({ externalId: "evt_1", link: { label: "PAY-000001", policyId } });
  });
});
