import { ArrowRight, Check, FileText, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { AmountDue } from "@/components/AmountDue";
import { EmptyState } from "@/components/Section";
import { StatusBadge } from "@/components/StatusBadge";
import { DOCUMENT_KIND, formatDate, formatMoment } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { listPolicyholderPolicies } from "@/server/services/accountService";

export default async function Page() {
  const session = await requireRole("policyholder");
  const policies = session.customerId ? await listPolicyholderPolicies(session.customerId) : [];
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-display">My policies</h1>
        <p className="text-sm text-ink-muted">What you are covered for, what you owe, and every document we sent you.</p>
      </div>
      {policies.length === 0 && <EmptyState icon={<ShieldCheck />}>You have no policies yet.</EmptyState>}
      {policies.map((p) => (
        <article key={p.id} className="overflow-hidden rounded-md border border-line bg-surface">
          <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-5 py-4">
            <span className="flex size-10 items-center justify-center rounded-md bg-brand-tint text-brand">
              <ShieldCheck className="size-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="font-semibold">Startup Liability</p>
              <Link href={`/account/policies/${p.id}`} className="font-mono text-xs text-brand hover:underline">
                {p.policyNumber}
              </Link>
            </div>
            <StatusBadge status={p.status} label={p.cancelEffectiveDate ? `Cancelled · effective ${formatDate(p.cancelEffectiveDate)}` : undefined} />
            <span className="text-sm text-ink-muted sm:ml-auto">
              Covers {formatDate(p.termStart)} to {formatDate(p.termEnd)}
            </span>
          </header>
          <div className="grid gap-6 p-5 md:grid-cols-[1fr_1.2fr]">
            <div className="space-y-2">
              <p className="text-label text-ink-muted">Your coverage</p>
              <ul className="space-y-2 text-sm">
                {p.coverage.map((line) => (
                  <li key={line} className="flex gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2} />
                    {line}
                  </li>
                ))}
              </ul>
            </div>
            <AmountDue policyId={p.id} balanceCents={p.balanceCents} payableNowCents={p.payableNowCents} pendingPayments={p.pendingPayments} />
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-paper/50 px-5 py-3 text-sm">
            {p.latestDocument ? (
              <p className="flex items-start gap-2">
                <FileText className="mt-0.5 size-4 shrink-0 text-ink-muted" strokeWidth={1.75} />
                <span>
                  Latest document:{" "}
                  <a href={`/api/documents/${p.latestDocument.id}`} target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">
                    {DOCUMENT_KIND[p.latestDocument.kind]}
                  </a>{" "}
                  <span className="whitespace-nowrap text-ink-muted">· {formatMoment(p.latestDocument.createdAt)}</span>
                </span>
              </p>
            ) : (
              <p className="text-ink-muted">No documents yet.</p>
            )}
            <Link href={`/account/policies/${p.id}`} className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
              Statement, payments and documents
              <ArrowRight className="size-4" strokeWidth={1.75} />
            </Link>
          </footer>
        </article>
      ))}
    </div>
  );
}
