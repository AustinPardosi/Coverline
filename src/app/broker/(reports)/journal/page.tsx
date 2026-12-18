import { BookOpenCheck, CircleCheck, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AsOfForm, AsOfPresets } from "@/components/AsOfPicker";
import { Money } from "@/components/Money";
import { EmptyState, Section } from "@/components/Section";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { reportDates } from "@/domain/earned";
import { InvalidDateError } from "@/domain/errors";
import { ACCOUNTS } from "@/domain/journal";
import { formatDate } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { bookSpan, journalReport } from "@/server/services/reportService";

export const metadata: Metadata = { title: "Journal · Coverline" };

/** Where each account's balance can be checked elsewhere in the app. */
const TIES_OUT: Record<keyof typeof ACCOUNTS, { text: string; href: string }> = {
  cash: { text: "Reconciliation checks every payment and refund against Stripe", href: "/broker/reconciliation" },
  receivable: { text: "The sum of every policy's balance on the policy list", href: "/broker" },
  unearned: { text: "Unearned on the earned premium report", href: "/broker/earned-premium" },
  earned: { text: "Earned on the earned premium report", href: "/broker/earned-premium" },
};

export default async function Page({ searchParams }: PageProps<"/broker/journal">) {
  await requireRole("broker");
  const { asOf: asked } = await searchParams;
  const today = new Date().toISOString().slice(0, 10); // where the page opens from; the engine is always given its date
  const opening = reportDates(today, await bookSpan());
  const picked = typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked);
  const asOf = picked ? asked : opening.asOf;
  let journal: Awaited<ReturnType<typeof journalReport>> | null = null;
  let error: string | null = null;
  try {
    journal = await journalReport(asOf);
  } catch (e) {
    if (!(e instanceof InvalidDateError)) throw e;
    error = e.message;
  }
  const balanced = journal && journal.trialBalance.totals.debitCents === journal.trialBalance.totals.creditCents;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-2xl space-y-1">
          <h1 className="text-display">Journal</h1>
          <p className="text-sm text-ink-muted">
            The ledger as double-entry accounting. Every line posted so far is one journal entry, read from its sign, and each policy&apos;s premium earned by the date
            moves from unearned to earned. Nothing here is stored: it is derived from the same lines as every statement.
          </p>
        </div>
        <AsOfForm path="/broker/journal" asOf={asOf} today={today} />
      </div>

      <AsOfPresets path="/broker/journal" asOf={asOf} today={today} presets={opening.presets} picked={picked} />

      {error && (
        <p role="alert" className="rounded-md border border-status-failed/30 bg-status-failed/5 px-4 py-3 text-sm text-status-failed">
          {error}
        </p>
      )}

      {journal && (
        <>
          <Section
            title={`Trial balance as of ${formatDate(asOf)}`}
            aside={
              balanced ? (
                <span className="flex items-center gap-1.5 text-sm text-status-paid">
                  <CircleCheck className="size-4" strokeWidth={1.75} />
                  Debits equal credits
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-sm text-status-failed">
                  <TriangleAlert className="size-4" strokeWidth={1.75} />
                  Out of balance
                </span>
              )
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead>Ties out with</TableHead>
                  <TableHead className="text-right">Debit</TableHead>
                  <TableHead className="text-right">Credit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {journal.trialBalance.rows.map((r) => (
                  <TableRow key={r.account} className="align-top">
                    <TableCell className="space-y-0.5">
                      <span className="block font-medium">{r.name}</span>
                      <span className="block text-xs text-ink-muted">{r.note}</span>
                    </TableCell>
                    <TableCell className="text-sm">
                      <Link href={TIES_OUT[r.account].href} className="text-brand hover:underline">
                        {TIES_OUT[r.account].text}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right">{r.debitCents > 0 ? <Money cents={r.debitCents} /> : <span className="text-ink-muted">–</span>}</TableCell>
                    <TableCell className="text-right">{r.creditCents > 0 ? <Money cents={r.creditCents} /> : <span className="text-ink-muted">–</span>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={2} className="text-sm">
                    Total
                  </TableCell>
                  <TableCell className="text-right">
                    <Money cents={journal.trialBalance.totals.debitCents} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money cents={journal.trialBalance.totals.creditCents} />
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </Section>

          <Section title="Journal entries" aside={<span className="text-sm text-ink-muted">{journal.entries.length} entries</span>}>
            {journal.entries.length === 0 ? (
              <EmptyState icon={<BookOpenCheck />}>No policies yet, so nothing is posted.</EmptyState>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Policy</TableHead>
                    <TableHead>Line</TableHead>
                    <TableHead>Effective</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead className="text-right">Debit</TableHead>
                    <TableHead className="text-right">Credit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {journal.entries.map((e, i) => (
                    <TableRow key={e.lineDisplayId ?? `${e.policyNumber}-earned-${i}`} className={e.lineDisplayId ? undefined : "bg-brand-tint/40"}>
                      <TableCell className="font-mono text-[13px] whitespace-nowrap">{e.policyNumber}</TableCell>
                      <TableCell className="font-mono text-[13px] whitespace-nowrap text-ink-muted">{e.lineDisplayId ?? "Earning"}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDate(e.effectiveDate)}</TableCell>
                      <TableCell className="min-w-56 text-sm whitespace-normal">{e.description}</TableCell>
                      {/* Classic journal form: the debit on top, the credit indented under it. */}
                      <TableCell className="text-sm whitespace-nowrap">
                        <span className="block">{ACCOUNTS[e.debit].name}</span>
                        <span className="block pl-6 text-ink-muted">{ACCOUNTS[e.credit].name}</span>
                      </TableCell>
                      <TableCell className="text-right align-top">
                        <Money cents={e.amountCents} />
                      </TableCell>
                      <TableCell className="text-right align-bottom">
                        <Money cents={e.amountCents} className="text-ink-muted" />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
