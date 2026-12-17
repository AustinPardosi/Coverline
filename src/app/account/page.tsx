import { requireRole } from "@/server/auth/guards";

export default async function Page() {
  await requireRole("policyholder");
  return (
    <div className="space-y-2">
      <h1 className="text-xl font-semibold">My policies</h1>
      <p className="text-sm text-muted-foreground">Your policies, amount due and payment buttons arrive in #17.</p>
    </div>
  );
}
