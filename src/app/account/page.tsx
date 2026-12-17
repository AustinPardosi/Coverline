import Link from "next/link";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDate } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { listCustomerPolicies } from "@/server/services/policyService";

export default async function Page() {
  const session = await requireRole("policyholder");
  const policies = session.customerId ? await listCustomerPolicies(session.customerId) : [];
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">My policies</h1>
      {policies.length === 0 ? (
        <p className="text-sm text-muted-foreground">You have no policies yet.</p>
      ) : (
        <ul className="space-y-2">
          {policies.map((p) => (
            <li key={p.id}>
              <Link href={`/account/policies/${p.id}`} className="flex items-center gap-3 rounded-lg border p-4 hover:bg-muted/40">
                <span className="font-mono font-medium">{p.policyNumber}</span>
                <StatusBadge status={p.status} />
                <span className="text-sm text-muted-foreground">
                  {formatDate(p.termStartDate)} to {formatDate(p.termEndDate)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
