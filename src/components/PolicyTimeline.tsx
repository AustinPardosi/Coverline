import { FileText, GitCommitVertical, Sparkles } from "lucide-react";
import { Money } from "@/components/Money";
import { EmptyState } from "@/components/Section";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DOCUMENT_KIND, formatDate, formatMoment, TRANSACTION_LABEL } from "@/lib/format";
import type { PolicyWorkspace } from "@/server/services/policyService";

export function PolicyTimeline({ timeline }: { timeline: PolicyWorkspace["timeline"] }) {
  if (timeline.length === 0) return <EmptyState icon={<GitCommitVertical />}>No transactions yet.</EmptyState>;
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
          <TableHead>Document</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {timeline.map((t) => (
          <TableRow key={t.id} className="align-top">
            <TableCell className="font-mono text-xs">{t.displayId}</TableCell>
            <TableCell className="min-w-56 space-y-1 whitespace-normal">
              <div className="font-medium">
                {TRANSACTION_LABEL[t.type]}
                {t.correctsDisplayId && <span className="font-mono text-xs font-normal whitespace-nowrap text-ink-muted"> · corrects {t.correctsDisplayId}</span>}
              </div>
              {t.reason && <div className="text-xs text-ink-muted">{t.reason}</div>}
              {t.aiSuggested && (
                <span className="inline-flex items-center gap-1 rounded-full bg-brand-tint px-2 py-0.5 text-label whitespace-nowrap text-brand">
                  <Sparkles className="size-3" strokeWidth={1.75} />
                  AI suggested, broker confirmed
                </span>
              )}
            </TableCell>
            <TableCell>{formatDate(t.effectiveDate)}</TableCell>
            <TableCell className="text-ink-muted">{formatMoment(t.recordedAt)}</TableCell>
            <TableCell>{t.actorName ?? "System"}</TableCell>
            <TableCell className="text-right">
              <Money cents={t.netCents} signed />
            </TableCell>
            <TableCell>
              {t.document ? (
                <a href={`/api/documents/${t.document.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-brand hover:underline">
                  <FileText className="size-3.5" strokeWidth={1.75} />
                  {DOCUMENT_KIND[t.document.kind]}
                  <span className="font-mono text-xs text-ink-muted">{t.document.displayId}</span>
                </a>
              ) : (
                <span className="text-ink-muted">None</span>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
