import Link from "next/link";
import { ActionButton } from "@/components/ActionButton";
import { Money } from "@/components/Money";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoment } from "@/lib/format";
import { createScenarioPolicy } from "@/server/actions/policyActions";
import { requireRole } from "@/server/auth/guards";
import { listPolicies } from "@/server/services/policyService";

export default async function Page({ searchParams }: PageProps<"/broker">) {
  await requireRole("broker");
  const { q } = await searchParams;
  const search = typeof q === "string" ? q.trim() : "";
  const { rows, kpis } = await listPolicies(search);
  const strip = [
    { label: "Active policies", value: <span className="tabular-nums">{kpis.activePolicies}</span> },
    { label: "Premium", value: <Money cents={kpis.premiumCents} /> },
    { label: "Total due", value: <Money cents={kpis.totalDueCents} /> },
    { label: "Total credit", value: <Money cents={kpis.totalCreditCents} /> },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">Policies</h1>
        <div className="flex gap-2">
          <ActionButton action={createScenarioPolicy} label="New scenario policy" pendingLabel="Creating and paying…" />
          <Button asChild>
            <Link href="/broker/customers/new">New policy</Link>
          </Button>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-4 rounded-lg border p-4 sm:grid-cols-4">
        {strip.map(({ label, value }) => (
          <div key={label}>
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>

      <form className="flex max-w-md gap-2">
        <Input type="search" name="q" defaultValue={search} placeholder="Policy number or customer name" aria-label="Search policies" />
        <Button type="submit" variant="outline">
          Search
        </Button>
        {search && (
          <Link href="/broker" className="self-center text-sm underline">
            Clear
          </Link>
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
              <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                {search ? `No policy matches “${search}”.` : "No policies yet. Issue one with New policy, or create the test scenario with New scenario policy."}
              </TableCell>
            </TableRow>
          )}
          {rows.map((p) => (
            <TableRow key={p.id}>
              <TableCell>
                <Link href={`/broker/policies/${p.id}`} className="font-mono underline underline-offset-4">
                  {p.policyNumber}
                </Link>
              </TableCell>
              <TableCell>{p.customerName}</TableCell>
              <TableCell>
                <StatusBadge status={p.status} label={p.cancelEffectiveDate ? `Cancelled · effective ${formatDate(p.cancelEffectiveDate)}` : undefined} />
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {formatDate(p.termStart)} to {formatDate(p.termEnd)}
              </TableCell>
              <TableCell>{p.coverageCodes.join(", ")}</TableCell>
              <TableCell className="text-right">
                <Money cents={Math.abs(p.balanceCents)} />
                {p.balanceCents < 0 && <span className="ml-1 text-sm text-muted-foreground">credit</span>}
              </TableCell>
              <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{p.lastActivityAt && formatMoment(p.lastActivityAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
