"use client";

import { CircleCheck, ExternalLink, Scale, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";
import { Money } from "@/components/Money";
import { EmptyState } from "@/components/Section";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMoment, formatMoney, stripeDashboardUrl } from "@/lib/format";
import { cn } from "@/lib/utils";
import { reconcile } from "@/server/actions/reconciliationActions";

/** Run the check on demand (one Stripe read per row); each repair applies Stripe's state to one row, then runs it again. */
export function ReconciliationPanel() {
  const [state, action, pending] = useActionState(reconcile, null);
  const report = state?.ok ? state.data.report : null;

  return (
    <div className="space-y-6">
      <form action={action} className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface p-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Checking with Stripe…" : report ? "Run again" : "Run reconciliation"}
        </Button>
        <span role="status" className="text-sm text-ink-muted">
          {state?.ok
            ? [state.data.repaired, `Checked ${state.data.report.rows.length} rows at ${formatMoment(new Date(state.data.ranAt))}.`].filter(Boolean).join(" ")
            : "Reads Stripe only; nothing changes until you click Repair on a row."}
        </span>
      </form>

      {state && !state.ok && (
        <p role="alert" className="rounded-md border border-status-failed/30 bg-status-failed/5 px-4 py-3 text-sm text-status-failed">
          {state.error.message}
        </p>
      )}

      {report && (
        <>
          <dl className="grid gap-4 sm:grid-cols-3">
            {[
              { label: "Payments", stripe: report.totals.stripeCollectedCents, ledger: report.totals.ledgerPaymentsCents, words: "Stripe collected / payment lines" },
              { label: "Refunds", stripe: report.totals.stripeRefundedCents, ledger: report.totals.ledgerRefundsCents, words: "Stripe refunded / refund lines, net of reversals" },
              { label: "Disputes", stripe: report.totals.stripeDisputedCents, ledger: report.totals.ledgerDisputesCents, words: "Stripe withdrew, less reinstated / dispute lines, net of reversals" },
            ].map(({ label, stripe, ledger, words }) => (
              <div key={label} className="rounded-md border border-line bg-surface p-4">
                <dt className="flex items-center gap-2 text-label text-ink-muted">
                  <Scale className="size-4" strokeWidth={1.75} />
                  {label}
                </dt>
                <dd className="mt-2 space-y-1">
                  <span className="flex items-baseline gap-2 text-2xl">
                    <Money cents={stripe} />
                    <span className="text-sm text-ink-muted">/</span>
                    <Money cents={ledger} className={cn(stripe !== ledger && "text-status-failed")} />
                  </span>
                  <span className="block text-xs text-ink-muted">{words}</span>
                </dd>
              </div>
            ))}
            <div className="rounded-md border border-line bg-surface p-4">
              <dt className="text-label text-ink-muted">Result</dt>
              <dd className={cn("mt-2 flex items-center gap-2 text-heading", report.mismatched ? "text-status-failed" : "text-status-paid")}>
                {report.mismatched ? <TriangleAlert className="size-5" /> : <CircleCheck className="size-5" />}
                {report.mismatched ? `${report.mismatched} of ${report.rows.length} need a look` : "Everything ties out"}
              </dd>
            </div>
          </dl>

          {report.rows.length === 0 ? (
            <EmptyState icon={<Scale />}>No payments or refunds yet, so there is nothing to check.</EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Row</TableHead>
                  <TableHead>Coverline</TableHead>
                  <TableHead>Stripe</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Ledger now</TableHead>
                  <TableHead className="text-right">Ledger per Stripe</TableHead>
                  <TableHead>Finding</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.rows.map((r) => (
                  <TableRow key={`${r.kind}:${r.id}`} className={cn("align-top", r.issues.length > 0 && "bg-status-failed/5")}>
                    <TableCell className="space-y-1">
                      <span className="block font-mono text-[13px] font-medium">
                        {r.displayId}
                        {r.kind === "dispute" && <span className="font-sans font-normal text-ink-muted"> dispute</span>}
                      </span>
                      <Link href={`/broker/policies/${r.policyId}`} className="block font-mono text-xs text-brand hover:underline">
                        {r.policyNumber}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.coverline.status} />
                    </TableCell>
                    <TableCell className="space-y-1">
                      {r.stripe.status ? <StatusBadge status={r.stripe.status} /> : <span className="text-xs text-ink-muted">No answer</span>}
                      {r.stripeId && r.kind === "dispute" && <span className="block font-mono text-xs text-ink-muted">{r.stripeId}</span>}
                      {r.stripeId && r.kind !== "dispute" && (
                        <a href={stripeDashboardUrl(r.stripeId)} target="_blank" rel="noreferrer" className="flex items-center gap-1 font-mono text-xs text-brand hover:underline">
                          {r.stripeId.slice(0, 14)}…<ExternalLink className="size-3" />
                        </a>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money cents={r.coverline.amountCents} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money cents={r.coverline.ledgerCents} signed />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money cents={r.expectedLedgerCents} signed className={cn(r.expectedLedgerCents !== r.coverline.ledgerCents && "text-status-failed")} />
                    </TableCell>
                    <TableCell className="max-w-72 space-y-2">
                      {r.issues.length === 0 ? (
                        <span className="flex items-center gap-1.5 text-sm text-status-paid">
                          <CircleCheck className="size-4" /> Ties out
                        </span>
                      ) : (
                        <ul className="space-y-1 text-sm text-status-failed">
                          {r.issues.map((issue) => (
                            <li key={issue}>{issue}</li>
                          ))}
                        </ul>
                      )}
                      {r.repairable && (
                        <form action={action}>
                          <input type="hidden" name="repair" value={`${r.kind}:${r.id}`} />
                          <Button type="submit" size="sm" variant="outline" disabled={pending} title={`Apply Stripe's ${formatMoney(r.stripe.amountCents ?? 0)} ${r.stripe.status} state, as the webhook would have`}>
                            Repair from Stripe
                          </Button>
                        </form>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
    </div>
  );
}
