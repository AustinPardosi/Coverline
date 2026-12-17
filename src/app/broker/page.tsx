import { requireRole } from "@/server/auth/guards";

export default async function Page() {
  await requireRole("broker");
  return (
    <div className="space-y-2">
      <h1 className="text-xl font-semibold">Policies</h1>
      <p className="text-sm text-muted-foreground">Policy list with search and KPIs arrives in #5.</p>
    </div>
  );
}
