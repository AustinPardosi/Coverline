// An in-memory Stripe for service tests: records every call and keeps the objects it "created".
import type Stripe from "stripe";
import type { StripeCheckoutSession, StripeGateway, StripePaymentIntent } from "@/server/integrations/stripe";

export function fakeStripe({ down = false } = {}) {
  const calls: { method: string; params: unknown; options?: unknown }[] = [];
  const sessions = new Map<string, StripeCheckoutSession>();
  const intents = new Map<string, StripePaymentIntent>();
  const sessionAmounts = new Map<string, number>();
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
      /** Server-confirmed bank payment: every test bank token starts out `processing`. */
      async create(params: Stripe.PaymentIntentCreateParams, options: Stripe.RequestOptions) {
        calls.push({ method: "paymentIntents.create", params, options });
        const intent: StripePaymentIntent = {
          id: `pi_test_${intents.size + 1}`,
          status: "processing",
          amount: params.amount,
          amount_received: 0,
          currency: params.currency,
          metadata: params.metadata as Stripe.Metadata,
          last_payment_error: null,
        };
        intents.set(intent.id, intent);
        return intent;
      },
      async cancel(id: string, params: Stripe.PaymentIntentCancelParams | undefined, options: Stripe.RequestOptions) {
        calls.push({ method: "paymentIntents.cancel", params: { id, ...params }, options });
        const intent: StripePaymentIntent = { ...found(intents, id), status: "canceled" };
        intents.set(id, intent);
        return intent;
      },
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
