import { requireRole } from "@/server/auth/guards";

export default async function Page() {
  await requireRole("policyholder");
  return (
    <div className="space-y-2">
      <h1 className="text-xl font-semibold">Payment</h1>
      <p className="text-sm text-muted-foreground">The Stripe Checkout return page arrives in #6.</p>
    </div>
  );
}
