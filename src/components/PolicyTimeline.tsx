import { Money } from "@/components/Money";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoment, TRANSACTION_LABEL } from "@/lib/format";
import type { PolicyWorkspace } from "@/server/services/policyService";

export function PolicyTimeline({ timeline }: { timeline: PolicyWorkspace["timeline"] }) {
  if (timeline.length === 0) return <p className="py-6 text-sm text-muted-foreground">No transactions yet.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Transaction</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Effective</TableHead>
          <TableHead>Recorded</TableHead>
          <TableHead>By</TableHead>
          <TableHead className="text-right">Net</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {timeline.map((t) => (
          <TableRow key={t.id}>
            <TableCell className="font-mono text-xs">{t.displayId}</TableCell>
            <TableCell>
              {TRANSACTION_LABEL[t.type]}
              {t.correctsDisplayId && <span className="text-xs text-muted-foreground"> · corrects {t.correctsDisplayId}</span>}
              {t.aiSuggested && <div className="text-xs text-muted-foreground">AI suggested, broker confirmed</div>}
              {t.reason && <div className="text-xs whitespace-normal text-muted-foreground">{t.reason}</div>}
            </TableCell>
            <TableCell>{formatDate(t.effectiveDate)}</TableCell>
            <TableCell className="text-muted-foreground">{formatMoment(t.recordedAt)}</TableCell>
            <TableCell>{t.actorName ?? "System"}</TableCell>
            <TableCell className="text-right">
              <Money cents={t.netCents} signed />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
