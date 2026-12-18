import { CalendarDays, Hourglass, PiggyBank, ScrollText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Money } from "@/components/Money";
import { EmptyState } from "@/components/Section";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { reportDates } from "@/domain/earned";
import { InvalidDateError } from "@/domain/errors";
import { RATING_V1 } from "@/domain/rating";
import { formatDate, formatFormula, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { requireRole } from "@/server/auth/guards";
import { bookSpan, earnedPremiumReport } from "@/server/services/reportService";

export const metadata: Metadata = { title: "Earned premium · Coverline" };

const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0); // display only

/** Earned and unearned: the share of the premium the term has used up, as a bar with its words. */
function EarnedBar({ earned, premium, className }: { earned: number; premium: number; className?: string }) {
  const pct = share(earned, premium);
  return (
    <div className={className}>
      <div className="flex h-2 overflow-hidden rounded-full bg-marigold/35" role="img" aria-label={`${pct}% earned`}>
        <span className="bg-brand" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default async function Page({ searchParams }: PageProps<"/broker/earned-premium">) {
  await requireRole("broker");
  const { asOf: asked } = await searchParams;
  const today = new Date().toISOString().slice(0, 10); // where the page opens from; the engine is always given its date
  const opening = reportDates(today, await bookSpan());
  const picked = typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked);
  const asOf = picked ? asked : opening.asOf;
  let report: Awaited<ReturnType<typeof earnedPremiumReport>> | null = null;
  let error: string | null = null;
  try {
    report = await earnedPremiumReport(asOf);
  } catch (e) {
    if (!(e instanceof InvalidDateError)) throw e;
    error = e.message;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl space-y-1">
          <h1 className="text-display">Earned premium</h1>
          <p className="text-sm text-ink-muted">
            Premium is earned day by day over each coverage&apos;s term. What is not earned yet is exactly what a cancellation on that date would give back.
          </p>
        </div>
        <form className="flex items-end gap-2">
          <label className="space-y-1.5">
            <span className="block text-label text-ink-muted">As of the start of</span>
            <Input type="date" name="asOf" defaultValue={asOf} required className="w-44" />
          </label>
          <Button type="submit" variant="outline">
            Show
          </Button>
          {asOf !== today && (
            <Button asChild variant="ghost">
              <Link href={`/broker/earned-premium?asOf=${today}`}>Today</Link>
            </Button>
          )}
        </form>
      </div>

      {(opening.presets.length > 0 || !picked) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {opening.presets.length > 0 && (
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="text-ink-muted">Quarter starts:</span>
              {opening.presets.map((date) => (
                <Link
                  key={date}
                  href={`/broker/earned-premium?asOf=${date}`}
                  aria-current={date === asOf ? "true" : undefined}
                  className={cn(
                    "rounded-sm border px-2 py-0.5 font-mono text-xs",
                    date === asOf ? "border-brand bg-brand text-white" : "border-line-strong text-ink hover:border-brand hover:text-brand",
                  )}
                >
                  {formatDate(date)}
                </Link>
              ))}
            </span>
          )}
          {!picked && asOf !== today && (
            <span className="text-ink-muted">
              Today, {formatDate(today)}, is {today < asOf ? "before every term starts" : "after every term ended"}, so the report opens on {formatDate(asOf)}.
            </span>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-md border border-status-failed/30 bg-status-failed/5 px-4 py-3 text-sm text-status-failed">
          {error}
        </p>
      )}

      {report && (
        <>
          <dl className="grid gap-4 sm:grid-cols-3">
            {[
              { label: "Policy premium", icon: <ScrollText />, cents: report.totals.premiumCents, note: "Charges, reversals and return premiums on the ledger" },
              { label: "Earned", icon: <PiggyBank />, cents: report.totals.earnedCents, note: `${share(report.totals.earnedCents, report.totals.premiumCents)}% of the premium, as of ${formatDate(asOf)}` },
              { label: "Unearned", icon: <Hourglass />, cents: report.totals.unearnedCents, note: "Cover still to give; returned if every policy cancelled on this date" },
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

          <div className="space-y-2 rounded-md border border-line bg-surface p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 text-ink-muted">
                <CalendarDays className="size-4" strokeWidth={1.75} />
                Book as of {formatDate(asOf)}
              </span>
              <span className="flex items-center gap-4 text-xs text-ink-muted">
                <span className="flex items-center gap-1.5">
                  <i aria-hidden className="size-2 rounded-full bg-brand" />
                  Earned {formatMoney(report.totals.earnedCents)}
                </span>
                <span className="flex items-center gap-1.5">
                  <i aria-hidden className="size-2 rounded-full bg-marigold/60" />
                  Unearned {formatMoney(report.totals.unearnedCents)}
                </span>
              </span>
            </div>
            <EarnedBar earned={report.totals.earnedCents} premium={report.totals.premiumCents} />
          </div>

          {report.policies.length === 0 ? (
            <EmptyState icon={<ScrollText />}>No policies yet, so there is no premium to earn.</EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Policy</TableHead>
                  <TableHead>How it was earned</TableHead>
                  <TableHead className="text-right">Premium</TableHead>
                  <TableHead className="text-right">Earned</TableHead>
                  <TableHead className="text-right">Unearned</TableHead>
                  <TableHead className="w-28">Earned share</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.policies.map((p) => (
                  <TableRow key={p.id} className="align-top">
                    <TableCell className="space-y-1">
                      <Link href={`/broker/policies/${p.id}`} className="block font-mono text-[13px] font-medium text-brand hover:underline">
                        {p.policyNumber}
                      </Link>
                      <span className="block font-medium">{p.legalName}</span>
                      <StatusBadge status={p.status} />
                    </TableCell>
                    <TableCell className="space-y-1 font-mono text-xs text-ink-muted">
                      {p.lines.map((l) => (
                        <span key={l.coverageId} className="block">
                          <span className="font-sans text-ink">{RATING_V1[l.code].name}</span> {formatFormula(l.calc)}
                          {l.penaltyCents > 0 && ` + ${formatMoney(l.penaltyCents)} kept by short-rate`} = {formatMoney(l.earnedCents)}
                        </span>
                      ))}
                    </TableCell>
                    <TableCell className="text-right">
                      <Money cents={p.premiumCents} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money cents={p.earnedCents} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money cents={p.unearnedCents} />
                    </TableCell>
                    <TableCell>
                      <EarnedBar earned={p.earnedCents} premium={p.premiumCents} className="mt-1.5" />
                      <span className="mt-1 block text-xs text-ink-muted">{share(p.earnedCents, p.premiumCents)}% earned</span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={2} className="text-sm">
                    Book total
                  </TableCell>
                  <TableCell className="text-right">
                    <Money cents={report.totals.premiumCents} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money cents={report.totals.earnedCents} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money cents={report.totals.unearnedCents} />
                  </TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            </Table>
          )}
        </>
      )}
    </div>
  );
}
