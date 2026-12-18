// An in-memory Stripe for service tests: records every call and keeps the objects it "created".
import type Stripe from "stripe";
import type { StripeCheckoutSession, StripeDispute, StripeGateway, StripePaymentIntent, StripeRefund } from "@/server/integrations/stripe";

export function fakeStripe({ down = false } = {}) {
  const calls: { method: string; params: unknown; options?: unknown }[] = [];
  const sessions = new Map<string, StripeCheckoutSession>();
  const intents = new Map<string, StripePaymentIntent>();
  const refunds = new Map<string, StripeRefund>();
  const disputes = new Map<string, StripeDispute>();
  const sessionAmounts = new Map<string, number>();
  let refundAnswer: "succeeded" | "pending" | "down" | "refused" = "succeeded";
  let cancelRefused = false;
  const found = <T>(map: Map<string, T>, id: string) => {
    const object = map.get(id);
    if (!object) throw new Error(`No such object: ${id}`);
    return object;
  };

  const fake = {
    calls,
    sessions,
    intents,
    customers: {
      async create(params: Stripe.CustomerCreateParams, options: Stripe.RequestOptions) {
        calls.push({ method: "customers.create", params, options });
        if (down) throw new Error("Stripe is unreachable");
        return { id: `cus_test_${calls.length}` };
      },
    },
    checkout: {
      sessions: {
        async create(params: Stripe.Checkout.SessionCreateParams, options: Stripe.RequestOptions) {
          calls.push({ method: "checkout.sessions.create", params, options });
          const id = `cs_test_${sessions.size + 1}`;
          const session: StripeCheckoutSession = { id, url: `https://checkout.stripe.test/${id}`, status: "open", payment_intent: null, metadata: params.metadata as Stripe.Metadata };
          sessions.set(id, session);
          sessionAmounts.set(id, params.line_items![0].price_data!.unit_amount!);
          return session;
        },
        async retrieve(id: string) {
          return found(sessions, id);
        },
      },
    },
    paymentIntents: {
      async retrieve(id: string) {
        return found(intents, id);
      },
      /** Server-confirmed: a test card succeeds at once (pm_card_createDispute is then disputed at once); every test bank token starts out `processing`. */
      async create(params: Stripe.PaymentIntentCreateParams, options: Stripe.RequestOptions) {
        calls.push({ method: "paymentIntents.create", params, options });
        const card = params.payment_method === "pm_card_visa" || params.payment_method === "pm_card_createDispute";
        const intent: StripePaymentIntent = {
          id: `pi_test_${intents.size + 1}`,
          status: card ? "succeeded" : "processing",
          amount: params.amount,
          amount_received: card ? params.amount : 0,
          currency: params.currency,
          metadata: params.metadata as Stripe.Metadata,
          last_payment_error: null,
        };
        intents.set(intent.id, intent);
        if (params.payment_method === "pm_card_createDispute") fake.disputePayment(intent.id);
        return intent;
      },
      async cancel(id: string, params: Stripe.PaymentIntentCancelParams | undefined, options: Stripe.RequestOptions) {
        calls.push({ method: "paymentIntents.cancel", params: { id, ...params }, options });
        if (cancelRefused)
          throw Object.assign(new Error("[req_test_1] You cannot cancel this PaymentIntent because the debit is being processed."), { type: "StripeInvalidRequestError", statusCode: 400 });
        const intent: StripePaymentIntent = { ...found(intents, id), status: "canceled" };
        intents.set(id, intent);
        return intent;
      },
    },
    refunds: {
      /** A card refund: Stripe answers `succeeded` at once (see answerRefunds). */
      async create(params: Stripe.RefundCreateParams, options: Stripe.RequestOptions) {
        calls.push({ method: "refunds.create", params, options });
        if (refundAnswer === "down") throw new Error("Stripe is unreachable");
        // What stripe-node 23 throws when Stripe answers 400: `type` names the error class (node_modules/stripe/esm/Error.js).
        if (refundAnswer === "refused")
          throw Object.assign(new Error("Charge ch_test_1 has already been refunded."), { type: "StripeInvalidRequestError", statusCode: 400, code: "charge_already_refunded" });
        const refund: StripeRefund = {
          id: `re_test_${refunds.size + 1}`,
          status: refundAnswer,
          amount: params.amount!,
          currency: "usd",
          metadata: params.metadata as Stripe.Metadata,
        };
        refunds.set(refund.id, refund);
        return refund;
      },
      async retrieve(id: string) {
        return found(refunds, id);
      },
    },
    disputes: {
      async retrieve(id: string) {
        return found(disputes, id);
      },
      async list(params: Stripe.DisputeListParams) {
        return { data: [...disputes.values()].filter((d) => !params.payment_intent || d.payment_intent === params.payment_intent) };
      },
      /** Evidence submitted (`submit: true`): the dispute goes under review; the outcome arrives later (see disputePayment). */
      async update(id: string, params: Stripe.DisputeUpdateParams, options: Stripe.RequestOptions) {
        calls.push({ method: "disputes.update", params: { id, ...params }, options });
        const dispute: StripeDispute = { ...found(disputes, id), status: "under_review" };
        disputes.set(id, dispute);
        return dispute;
      },
      /** Accepting the dispute closes it as lost: the funds stay with the cardholder. */
      async close(id: string, params: Stripe.DisputeCloseParams | undefined, options: Stripe.RequestOptions) {
        calls.push({ method: "disputes.close", params: { id, ...params }, options });
        const dispute: StripeDispute = { ...found(disputes, id), status: "lost" };
        disputes.set(id, dispute);
        return dispute;
      },
    },

    /** Stripe answers every PaymentIntent cancel with a 400: a bank debit already sent to the bank can't be cancelled (seen on the real sandbox, message and its request-ID prefix included). */
    refuseCancels() {
      cancelRefused = true;
    },
    /** How Stripe answers the next refund creates: `pending` is what a bank refund answers, `down` never answers, `refused` is a 400. */
    answerRefunds(status: typeof refundAnswer) {
      refundAnswer = status;
    },

    /** What Stripe reports later about a refund, e.g. card 5126: `succeeded`, then `failed` a few minutes on. */
    settleRefund(id: string, status: "succeeded" | "failed" | "canceled", failure_reason?: string) {
      refunds.set(id, { ...found(refunds, id), status, ...(failure_reason && { failure_reason }) });
    },

    /**
     * What Stripe reports about a card dispute on a PaymentIntent, as it moves: an inquiry withdraws nothing,
     * a dispute withdraws the amount (the $15.00 fee is a separate field Coverline ignores), a won one reinstates it.
     */
    disputePayment(
      intentId: string,
      { status = "needs_response", reason = "fraudulent", withdrawn = status.startsWith("warning") ? 0 : found(intents, intentId).amount, reinstated = status === "won" ? withdrawn : 0 }:
        { status?: Stripe.Dispute.Status; reason?: string; withdrawn?: number; reinstated?: number } = {},
    ) {
      const existing = [...disputes.values()].find((d) => d.payment_intent === intentId);
      const dispute: StripeDispute = {
        id: existing?.id ?? `du_test_${disputes.size + 1}`,
        status,
        reason,
        amount: found(intents, intentId).amount,
        currency: "usd",
        payment_intent: intentId,
        is_charge_refundable: withdrawn === 0,
        balance_transactions: [...(withdrawn ? [{ amount: -withdrawn }] : []), ...(reinstated ? [{ amount: reinstated }] : [])],
      };
      disputes.set(dispute.id, dispute);
      return dispute;
    },

    /** What Stripe does when the customer pays in Checkout: the session completes with a PaymentIntent. */
    pay(sessionId: string, status: Stripe.PaymentIntent.Status = "succeeded", overrides: Partial<StripePaymentIntent> = {}) {
      const session = found(sessions, sessionId);
      const intentId = (session.payment_intent as string | null) ?? `pi_test_${intents.size + 1}`;
      const amount = sessionAmounts.get(sessionId)!;
      sessions.set(sessionId, { ...session, status: "complete", payment_intent: intentId });
      const intent: StripePaymentIntent = {
        id: intentId,
        status,
        amount,
        amount_received: status === "succeeded" ? amount : 0,
        currency: "usd",
        metadata: { payment_id: session.metadata!.payment_id },
        last_payment_error: null,
        ...overrides,
      };
      intents.set(intentId, intent);
      return intent;
    },
  };
  return fake satisfies StripeGateway;
}

/** A Stripe event as the webhook route hands it over: the object's ID matters, its body does not. */
export const stripeEvent = (id: string, type: string, objectId: string) => ({ id, type, data: { object: { id: objectId } } });
