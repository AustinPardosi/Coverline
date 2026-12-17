import { requireRole } from "@/server/auth/guards";

export default async function Page() {
  await requireRole("broker");
  return (
    <div className="space-y-2">
      <h1 className="text-xl font-semibold">New policy</h1>
      <p className="text-sm text-muted-foreground">Create a customer and issue a policy arrives in #4.</p>
    </div>
  );
}
