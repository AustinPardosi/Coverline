import Stripe from "stripe";

let client: Stripe | undefined;

/** The one Stripe client (test mode keys only), pinned to the API version the SDK was built for. */
export function getStripe(): Stripe {
  return (client ??= new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: "2026-11-18.endive" }));
}

/** The part of the Stripe client a service uses; the real client fits it and a test passes a fake. */
export type StripeCustomers = {
  customers: { create(params: Stripe.CustomerCreateParams, options: Stripe.RequestOptions): Promise<{ id: string }> };
};

export type StripePaymentIntent = Pick<Stripe.PaymentIntent, "id" | "status" | "amount" | "amount_received" | "currency" | "metadata" | "last_payment_error">;
export type StripeCheckoutSession = Pick<Stripe.Checkout.Session, "id" | "url" | "status" | "payment_intent" | "metadata">;
export type StripeRefund = Pick<Stripe.Refund, "id" | "status" | "amount" | "currency" | "metadata" | "failure_reason">;
/** balance_transactions: the funds Stripe withdrew (negative) and reinstated (positive) for this dispute; the fee is separate. */
export type StripeDispute = Pick<Stripe.Dispute, "id" | "status" | "reason" | "amount" | "currency" | "payment_intent" | "is_charge_refundable"> & {
  balance_transactions: Pick<Stripe.BalanceTransaction, "amount">[];
};

export type StripeGateway = StripeCustomers & {
  checkout: {
    sessions: {
      create(params: Stripe.Checkout.SessionCreateParams, options: Stripe.RequestOptions): Promise<StripeCheckoutSession>;
      retrieve(id: string): Promise<StripeCheckoutSession>;
    };
  };
  paymentIntents: {
    retrieve(id: string): Promise<StripePaymentIntent>;
    create(params: Stripe.PaymentIntentCreateParams, options: Stripe.RequestOptions): Promise<StripePaymentIntent>;
    cancel(id: string, params: Stripe.PaymentIntentCancelParams | undefined, options: Stripe.RequestOptions): Promise<StripePaymentIntent>;
  };
  refunds: {
    create(params: Stripe.RefundCreateParams, options: Stripe.RequestOptions): Promise<StripeRefund>;
    retrieve(id: string): Promise<StripeRefund>;
  };
  disputes: {
    retrieve(id: string): Promise<StripeDispute>;
    list(params: Stripe.DisputeListParams): Promise<{ data: StripeDispute[] }>;
    update(id: string, params: Stripe.DisputeUpdateParams, options: Stripe.RequestOptions): Promise<StripeDispute>;
    close(id: string, params: Stripe.DisputeCloseParams | undefined, options: Stripe.RequestOptions): Promise<StripeDispute>;
  };
};

/**
 * Idempotency-Key for one Stripe POST. Display IDs alone repeat across `db:reset` and between dev and
 * production (same Stripe sandbox), and Stripe replays a key's first response for 24 hours, so the
 * row's UUID makes it unique. A retry of the same row sends the same key.
 */
export function idempotencyKey(row: { displayId: string; id: string }, action: string) {
  return `${row.displayId}:${action}:${row.id}`;
}

/**
 * Stripe answered and said no: stripe-node types a 400/404 as StripeInvalidRequestError and a 402 as StripeCardError.
 * The same request can never succeed. Anything else (no answer, 5xx, rate limit, auth) may succeed on a retry with the same key.
 */
export function stripeRefused(error: unknown): boolean {
  const type = (error as { type?: unknown } | null)?.type;
  return type === "StripeInvalidRequestError" || type === "StripeCardError";
}
