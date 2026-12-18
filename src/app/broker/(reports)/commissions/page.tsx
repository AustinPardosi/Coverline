import { BadgePercent, HandCoins, ScrollText, Undo2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Money } from "@/components/Money";
import { EmptyState } from "@/components/Section";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoney, TRANSACTION_LABEL } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { commissionReport } from "@/server/services/reportService";

export const metadata: Metadata = { title: "Commissions · Coverline" };

export default async function Page() {
  await requireRole("broker");
  const report = await commissionReport();
  const { totals, rate } = report;

  return (
    <div className="space-y-6">
      <div className="max-w-2xl space-y-1">
        <h1 className="text-display">Commissions</h1>
        <p className="text-sm text-ink-muted">
          The broker earns {rate} of the premium each transaction writes. When premium goes back, through a return premium or a correction that lowers it,
          that share of the commission goes back too: a chargeback.
        </p>
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        {[
          { label: "Policy premium", icon: <ScrollText />, cents: totals.premiumCents, note: "Charges, reversals and return premiums on the ledger" },
          { label: "Commission", icon: <HandCoins />, cents: totals.commissionCents, note: `${rate} of each transaction's premium, chargebacks taken off` },
          { label: "Chargebacks", icon: <Undo2 />, cents: totals.chargebackCents, note: "Commission given back on premium that was returned" },
        ].map(({ label, icon, cents, note }) => (
          <div key={label} className="rounded-md border border-line bg-surface p-4">
            <dt className="flex items-center gap-2 text-label text-ink-muted [&_svg]:size-4 [&_svg]:stroke-[1.75]">
              {icon}
              {label}
            </dt>
            <dd className="mt-2 space-y-1">
              <Money cents={cents} className="block text-2xl" />
              <span className="block text-xs text-ink-muted">{note}</span>
            </dd>
          </div>
        ))}
      </dl>

      {report.transactions.length === 0 ? (
        <EmptyState icon={<BadgePercent />}>No transactions yet, so no commission.</EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Transaction</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>What happened</TableHead>
              <TableHead>Effective · recorded</TableHead>
              <TableHead className="text-right">Premium</TableHead>
              <TableHead className="text-right">Commission</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.transactions.map((t) => (
              <TableRow key={t.transactionDisplayId} className="align-top">
                <TableCell>
                  <Link href={`/broker/policies/${t.policyId}#history`} className="font-mono text-[13px] font-medium text-brand hover:underline">
                    {t.transactionDisplayId}
                  </Link>
                </TableCell>
                <TableCell className="font-medium">{t.legalName}</TableCell>
                <TableCell>
                  {TRANSACTION_LABEL[t.type]}
                  {t.commissionCents < 0 && <span className="ml-2 text-xs text-ink-muted">chargeback</span>}
                </TableCell>
                <TableCell className="text-sm whitespace-nowrap">
                  {formatDate(t.effectiveDate)}
                  <span className="block text-xs text-ink-muted">recorded {formatDate(t.recordedAt.toISOString().slice(0, 10))}</span>
                </TableCell>
                <TableCell className="text-right">
                  <Money cents={t.premiumCents} signed />
                </TableCell>
                <TableCell className="text-right">
                  <Money cents={t.commissionCents} signed />
                  <span className="block font-mono text-xs text-ink-muted">
                    {rate} × {formatMoney(t.premiumCents, { signed: true })}
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={4} className="text-sm">
                Book total
              </TableCell>
              <TableCell className="text-right">
                <Money cents={totals.premiumCents} signed />
              </TableCell>
              <TableCell className="text-right">
                <Money cents={totals.commissionCents} signed />
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      )}
    </div>
  );
}
