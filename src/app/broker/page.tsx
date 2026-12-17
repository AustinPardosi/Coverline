import { CircleDollarSign, FileText, Plus, Search, Undo2, Wallet } from "lucide-react";
import Link from "next/link";
import { ActionButton } from "@/components/ActionButton";
import { Money } from "@/components/Money";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoment } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createScenarioPolicy } from "@/server/actions/policyActions";
import { requireRole } from "@/server/auth/guards";
import { listPolicies } from "@/server/services/policyService";

export default async function Page({ searchParams }: PageProps<"/broker">) {
  await requireRole("broker");
  const { q } = await searchParams;
  const search = typeof q === "string" ? q.trim() : "";
  const { rows, kpis } = await listPolicies(search);
  const strip = [
    { label: "Active policies", icon: <FileText />, value: <span className="font-mono font-medium tabular-nums">{kpis.activePolicies}</span> },
    { label: "Premium", icon: <Wallet />, value: <Money cents={kpis.premiumCents} /> },
    { label: "Total due", icon: <CircleDollarSign />, value: <Money cents={kpis.totalDueCents} className={cn(kpis.totalDueCents > 0 && "text-status-due")} /> },
    { label: "Total credit", icon: <Undo2 />, value: <Money cents={kpis.totalCreditCents} className={cn(kpis.totalCreditCents > 0 && "text-status-credit")} /> },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-display">Policies</h1>
          <p className="text-sm text-ink-muted">Every Startup Liability policy you administer, with its balance and last activity.</p>
        </div>
        <div className="flex gap-2">
          <ActionButton action={createScenarioPolicy} label="New scenario policy" pendingLabel="Creating and paying…" />
          <Button asChild>
            <Link href="/broker/customers/new">
              <Plus />
              New policy
            </Link>
          </Button>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {strip.map(({ label, icon, value }) => (
          <div key={label} className="rounded-md border border-line bg-surface p-4">
            <dt className="flex items-center gap-2 text-label text-ink-muted [&_svg]:size-4 [&_svg]:stroke-[1.75]">
              {icon}
              {label}
            </dt>
            <dd className="mt-2 text-2xl">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="space-y-3">
        <form className="flex max-w-md gap-2">
          <div className="relative flex-1">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" strokeWidth={1.75} />
            <Input type="search" name="q" defaultValue={search} placeholder="Policy number or customer name" aria-label="Search policies" className="pl-9" />
          </div>
          <Button type="submit" variant="outline">
            Search
          </Button>
          {search && (
            <Button asChild variant="ghost">
              <Link href="/broker">Clear</Link>
            </Button>
          )}
        </form>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Policy</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Term</TableHead>
              <TableHead>Coverages</TableHead>
              <TableHead className="text-right">Balance</TableHead>
              <TableHead>Last activity</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="py-12 text-center whitespace-normal text-ink-muted">
                  {search ? `No policy matches “${search}”.` : "No policies yet. Issue one with New policy, or create the test scenario with New scenario policy."}
                </TableCell>
              </TableRow>
            )}
            {rows.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Link href={`/broker/policies/${p.id}`} className="font-mono text-[13px] font-medium text-brand hover:underline hover:underline-offset-4">
                    {p.policyNumber}
                  </Link>
                </TableCell>
                <TableCell className="font-medium">{p.customerName}</TableCell>
                <TableCell>
                  <StatusBadge status={p.status} label={p.cancelEffectiveDate ? `Cancelled · effective ${formatDate(p.cancelEffectiveDate)}` : undefined} />
                </TableCell>
                <TableCell className="text-ink-muted">
                  {formatDate(p.termStart)} to {formatDate(p.termEnd)}
                </TableCell>
                <TableCell>
                  <span className="flex gap-1">
                    {p.coverageCodes.map((code) => (
                      <span key={code} className="rounded-sm border border-line bg-paper px-1.5 py-px font-mono text-[11px] text-ink">
                        {code}
                      </span>
                    ))}
                  </span>
                </TableCell>
                <TableCell className="text-right">
                  <Money cents={Math.abs(p.balanceCents)} className={cn(p.balanceCents > 0 && "text-status-due", p.balanceCents < 0 && "text-status-credit")} />
                  <span className={cn("ml-1.5 inline-block w-11 text-left text-xs", p.balanceCents > 0 ? "text-status-due" : p.balanceCents < 0 ? "text-status-credit" : "text-ink-muted")}>
                    {p.balanceCents > 0 ? "due" : p.balanceCents < 0 ? "credit" : "paid up"}
                  </span>
                </TableCell>
                <TableCell className="text-ink-muted">{p.lastActivityAt && formatMoment(p.lastActivityAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
