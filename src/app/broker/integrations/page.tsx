import { requireRole } from "@/server/auth/guards";

export default async function Page() {
  await requireRole("broker");
  return (
    <div className="space-y-2">
      <h1 className="text-xl font-semibold">Integration log</h1>
      <p className="text-sm text-muted-foreground">Every Stripe and Mailtrap call, with Replay, arrives in #8.</p>
    </div>
  );
}
