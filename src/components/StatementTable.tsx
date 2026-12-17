import { Money } from "@/components/Money";
import { TraceDrawer } from "@/components/TraceDrawer";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoment } from "@/lib/format";
import type { PolicyWorkspace } from "@/server/services/policyService";
import type { Trace } from "@/server/services/traceService";

/** Every ledger line in posting order with its running balance. Reversed lines stay, struck through. Click a line to trace it. */
export function StatementTable({ rows, traces }: { rows: PolicyWorkspace["statement"]; traces: Trace[] }) {
  if (rows.length === 0) return <p className="py-6 text-sm text-muted-foreground">No ledger lines yet.</p>;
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
            <TableRow key={r.id} className={reversed ? "text-muted-foreground" : undefined}>
              <TableCell className="font-mono text-xs">{r.displayId}</TableCell>
              <TableCell>{formatDate(r.effectiveDate)}</TableCell>
              <TableCell className="text-muted-foreground">{formatMoment(r.postedAt)}</TableCell>
              <TableCell className="whitespace-normal">
                <TraceDrawer trace={traces[i]} className={reversed ? "line-through" : undefined}>
                  {r.description}
                </TraceDrawer>
                <div className="text-xs text-muted-foreground">
                  {[r.transactionDisplayId, reversed && `reversed by ${r.reversedByDisplayId}`].filter(Boolean).join(" · ")}
                </div>
              </TableCell>
              <TableCell className="text-right">
                <Money cents={r.amountCents} signed className={reversed ? "line-through" : undefined} />
              </TableCell>
              <TableCell className="text-right">
                <Money cents={r.balanceCents} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
