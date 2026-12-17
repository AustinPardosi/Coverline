import { requireRole } from "@/server/auth/guards";

export default async function Page({ params }: PageProps<"/broker/policies/[id]">) {
  await requireRole("broker");
  const { id } = await params;
  return (
    <div className="space-y-2">
      <h1 className="text-xl font-semibold">Policy workspace</h1>
      <p className="text-sm text-muted-foreground">Header, coverages, timeline, statement, payments and documents arrive in #4 onward. (policy {id})</p>
    </div>
  );
}
