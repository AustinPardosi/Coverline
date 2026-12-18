import { ChevronDown, CircleDollarSign, FileText, FlaskConical, MessageSquare, Plus, Search, Undo2, Wallet } from "lucide-react";
import Link from "next/link";
import { ActionButton } from "@/components/ActionButton";
import { Money } from "@/components/Money";
import { Section } from "@/components/Section";
import { StatusBadge } from "@/components/StatusBadge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoment } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createScenarioPolicy } from "@/server/actions/policyActions";
import { requireRole } from "@/server/auth/guards";
import { listOpenChangeRequests } from "@/server/services/changeRequestService";
import { listPolicies } from "@/server/services/policyService";
import { SCENARIOS, type Scenario } from "@/server/services/scenarioService";

export default async function Page({ searchParams }: PageProps<"/broker">) {
  await requireRole("broker");
  const { q } = await searchParams;
  const search = typeof q === "string" ? q.trim() : "";
  const [{ rows, kpis }, requests] = await Promise.all([listPolicies(search), listOpenChangeRequests()]);
  const strip = [
    { label: "Active policies", icon: <FileText />, value: <span className="font-mono font-medium tabular-nums">{kpis.activePolicies}</span> },
    { label: "Premium", icon: <Wallet />, value: <Money cents={kpis.premiumCents} /> },
    { label: "Total due", icon: <CircleDollarSign />, value: <Money cents={kpis.totalDueCents} className={cn(kpis.totalDueCents > 0 && "text-status-due")} /> },
    { label: "Total credit", icon: <Undo2 />, value: <Money cents={kpis.totalCreditCents} className={cn(kpis.totalCreditCents > 0 && "text-status-credit")} /> },
  ];

  return (
    <div className="space-y-6">
      <div className="relative flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-display">Policies</h1>
          <p className="text-sm text-ink-muted">Every Startup Liability policy you administer, with its balance and last activity.</p>
        </div>
        <div className="flex gap-2 sm:ml-auto">
          <details className="group sm:relative">
            <summary className={cn(buttonVariants({ variant: "outline" }), "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
              <FlaskConical />
              Demo scenarios
              <ChevronDown className="transition-transform group-open:rotate-180" />
            </summary>
            {/* On a phone the menu spans the header row (the nearest positioned box); from sm it hangs from the button's right edge. */}
            <div className="absolute inset-x-0 z-20 mt-2 space-y-1 rounded-md border border-line bg-surface p-2 shadow-lg sm:right-0 sm:left-auto sm:w-[28rem]">
              <p className="px-2 pt-1 pb-2 text-xs text-ink-muted">
                A fresh Acme Robotics policy in one of the spec&apos;s golden states, through the real actions and Stripe test cards. No email is sent. Takes
                about 15 seconds.
              </p>
              {(Object.entries(SCENARIOS) as [Scenario, (typeof SCENARIOS)[Scenario]][]).map(([key, s]) => (
                <div key={key} className="flex items-center justify-between gap-3 rounded-sm px-2 py-2 hover:bg-brand-tint/40">
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium">{s.title}</p>
                    <p className="text-xs text-ink-muted">{s.detail}</p>
                  </div>
                  <ActionButton action={createScenarioPolicy.bind(null, key)} label="Create" pendingLabel="Creating…" size="sm" />
                </div>
              ))}
            </div>
          </details>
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
            <dd className="mt-2 text-xl sm:text-2xl">{value}</dd>
          </div>
        ))}
      </dl>

      {requests.length === 0 ? (
        <p className="flex items-center gap-2 rounded-md border border-line bg-surface px-4 py-2.5 text-sm text-ink-muted">
          <MessageSquare className="size-4" strokeWidth={1.75} />
          No open change requests. Policyholders ask for changes from their policy page.
        </p>
      ) : (
        <Section title="Change requests" aside={<span className="text-sm text-ink-muted">{requests.length} open, oldest first</span>}>
          <ul className="divide-y divide-line rounded-md border border-line bg-surface">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                <Link href={`/broker/policies/${r.policyId}?request=${r.id}`} className="font-mono text-[13px] font-medium text-brand hover:underline hover:underline-offset-4">
                  {r.policyNumber}
                </Link>
                <span className="font-medium">{r.customerName}</span>
                <span className="min-w-0 flex-1 truncate">“{r.message}”</span>
                <span className="text-xs text-ink-muted">
                  {r.displayId} · {r.requestedBy} · {formatMoment(r.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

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
                  {search ? `No policy matches “${search}”.` : "No policies yet. Issue one with New policy, or make one from Demo scenarios."}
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
