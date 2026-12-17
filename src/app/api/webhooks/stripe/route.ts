import type Stripe from "stripe";
import { getStripe } from "@/server/integrations/stripe";
import { handleStripeEvent } from "@/server/services/eventService";

export const runtime = "nodejs";

/** Stripe webhooks: verify the signature on the raw body (fail = 400, nothing stored), then run the pipeline. */
export async function POST(req: Request) {
  const stripe = getStripe();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(await req.text(), req.headers.get("stripe-signature") ?? "", process.env.STRIPE_WEBHOOK_SECRET!);
  } catch {
    return Response.json({ error: "Invalid signature" }, { status: 400 });
  }
  const { status, outcome } = await handleStripeEvent(event, { stripe });
  return Response.json({ outcome }, { status });
}
