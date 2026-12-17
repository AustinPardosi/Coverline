import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { customers } from "@/server/db/schema";
import { idempotencyKey, type StripeCustomers } from "@/server/integrations/stripe";
import { logOutbound } from "./eventService";

/**
 * The customer's Stripe Customer ID, creating it if it is still missing. Call after the DB
 * transaction commits, never inside it. Returns null when Stripe fails; the next payment tries again.
 */
export async function ensureStripeCustomer(customerId: string, stripe: StripeCustomers): Promise<string | null> {
  const [customer] = await db.select().from(customers).where(eq(customers.id, customerId));
  if (customer.stripeCustomerId) return customer.stripeCustomerId;

  const params = { name: customer.legalName, email: customer.email, metadata: { customer_id: customer.displayId } };
  const key = idempotencyKey(customer, "create");
  try {
    const { id } = await stripe.customers.create(params, { idempotencyKey: key });
    await db.update(customers).set({ stripeCustomerId: id }).where(eq(customers.id, customerId));
    await logOutbound({ provider: "stripe", type: "POST /v1/customers", externalId: id, payload: { request: params, idempotencyKey: key } });
    return id;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await logOutbound({ provider: "stripe", type: "POST /v1/customers", externalId: key, payload: { request: params }, error: message });
    return null;
  }
}
