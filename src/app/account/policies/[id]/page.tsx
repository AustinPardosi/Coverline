import { requireRole } from "@/server/auth/guards";

export default async function Page({ params }: PageProps<"/account/policies/[id]">) {
  await requireRole("policyholder");
  const { id } = await params;
  return (
    <div className="space-y-2">
      <h1 className="text-xl font-semibold">Policy</h1>
      <p className="text-sm text-muted-foreground">Coverage, statement and documents arrive in #17. (policy {id})</p>
    </div>
  );
}
