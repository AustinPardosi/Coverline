import { ScrollText } from "lucide-react";
import { Money, balanceTone } from "@/components/Money";
import { EmptyState } from "@/components/Section";
import { TraceDrawer } from "@/components/TraceDrawer";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoment } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PolicyWorkspace } from "@/server/services/policyService";
import type { Trace } from "@/server/services/traceService";

/** Every ledger line in posting order with its running balance. Reversed lines stay, struck through. Click anywhere on a line to trace it. */
export function StatementTable({ rows, traces }: { rows: PolicyWorkspace["statement"]; traces: Trace[] }) {
  if (rows.length === 0) return <EmptyState icon={<ScrollText />}>No ledger lines yet.</EmptyState>;
  const closing = rows[rows.length - 1].balanceCents;
  const tone = balanceTone(closing);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Line</TableHead>
          <TableHead>Effective</TableHead>
          <TableHead>Recorded</TableHead>
          <TableHead>What happened</TableHead>
          <TableHead className="text-right">Amount</TableHead>
          <TableHead className="text-right">Balance</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => {
          const reversed = r.reversedByDisplayId !== null;
          return (
            // The trace button stretches over its row (after:inset-0), so a click anywhere on the line opens it.
            <TableRow key={r.id} className={cn("relative cursor-pointer", reversed && "text-ink-muted")}>
              <TableCell className="font-mono text-xs">{r.displayId}</TableCell>
              <TableCell>{formatDate(r.effectiveDate)}</TableCell>
              <TableCell className="text-ink-muted">{formatMoment(r.postedAt)}</TableCell>
              <TableCell className="min-w-56 whitespace-normal">
                <TraceDrawer
                  trace={traces[i]}
                  className={cn(
                    "font-medium underline decoration-line-strong/60 decoration-dotted underline-offset-4 after:absolute after:inset-0 hover:text-brand hover:decoration-brand",
                    reversed && "font-normal no-underline line-through decoration-line-strong decoration-solid",
                  )}
                >
                  {r.description}
                </TraceDrawer>
                <div className="mt-0.5 font-mono text-xs text-ink-muted">
                  {[r.transactionDisplayId, reversed && `Reversed by ${r.reversedByDisplayId}`].filter(Boolean).join(" · ")}
                </div>
              </TableCell>
              <TableCell className="text-right">
                <Money cents={r.amountCents} signed className={reversed ? "line-through decoration-line-strong" : undefined} />
              </TableCell>
              <TableCell className="text-right">
                <Money cents={r.balanceCents} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
      <TableFooter>
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={5} className={cn("text-right text-sm", tone.className)}>
            {tone.label}
          </TableCell>
          <TableCell className="text-right">
            <Money cents={Math.abs(closing)} className={tone.className} />
          </TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  );
}
