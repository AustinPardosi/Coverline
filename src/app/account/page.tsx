import Link from "next/link";
import { AmountDue } from "@/components/AmountDue";
import { StatusBadge } from "@/components/StatusBadge";
import { DOCUMENT_KIND, formatDate, formatMoment } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { listPolicyholderPolicies } from "@/server/services/accountService";

export default async function Page() {
  const session = await requireRole("policyholder");
  const policies = session.customerId ? await listPolicyholderPolicies(session.customerId) : [];
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">My policies</h1>
      {policies.length === 0 && <p className="text-sm text-muted-foreground">You have no policies yet.</p>}
      {policies.map((p) => (
        <article key={p.id} className="space-y-4 rounded-lg border p-5">
          <header className="flex flex-wrap items-center gap-3">
            <Link href={`/account/policies/${p.id}`} className="font-mono font-semibold underline underline-offset-4">
              {p.policyNumber}
            </Link>
            <StatusBadge status={p.status} label={p.cancelEffectiveDate ? `Cancelled · effective ${formatDate(p.cancelEffectiveDate)}` : undefined} />
            <span className="text-sm text-muted-foreground">
              Covers {formatDate(p.termStart)} to {formatDate(p.termEnd)}
            </span>
          </header>
          <ul className="space-y-1 text-sm">
            {p.coverage.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <AmountDue policyId={p.id} balanceCents={p.balanceCents} payableNowCents={p.payableNowCents} pendingPayments={p.pendingPayments} />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-sm">
            {p.latestDocument ? (
              <p>
                Latest document:{" "}
                <a href={`/api/documents/${p.latestDocument.id}`} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                  {DOCUMENT_KIND[p.latestDocument.kind]}
                </a>{" "}
                <span className="text-muted-foreground">· {formatMoment(p.latestDocument.createdAt)}</span>
              </p>
            ) : (
              <p className="text-muted-foreground">No documents yet.</p>
            )}
            <Link href={`/account/policies/${p.id}`} className="underline underline-offset-4">
              Statement, payments and documents
            </Link>
          </div>
        </article>
      ))}
    </div>
  );
}
