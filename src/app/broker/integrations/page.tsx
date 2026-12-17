import { ArrowDownLeft, ArrowUpRight, Inbox } from "lucide-react";
import Link from "next/link";
import { z } from "zod";
import { ReplayButton } from "@/components/ReplayButton";
import { EmptyState } from "@/components/Section";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatMoment } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { direction, eventOutcome, provider } from "@/server/db/schema";
import { listIntegrationEvents } from "@/server/services/eventService";

const Filter = z.object({
  provider: z.enum(provider.enumValues).optional().catch(undefined),
  direction: z.enum(direction.enumValues).optional().catch(undefined),
  outcome: z.enum(eventOutcome.enumValues).optional().catch(undefined),
});
const NAMES: Record<string, string> = { openrouter: "OpenRouter" };
const words = (value: string) => NAMES[value] ?? value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");

export default async function Page({ searchParams }: PageProps<"/broker/integrations">) {
  await requireRole("broker");
  const filter = Filter.parse(await searchParams);
  const events = await listIntegrationEvents(filter);
  const filtered = Object.values(filter).some(Boolean);
  const selects = [
    { name: "provider", values: provider.enumValues },
    { name: "direction", values: direction.enumValues },
    { name: "outcome", values: eventOutcome.enumValues },
  ] as const;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-display">Integration log</h1>
        <p className="text-sm text-ink-muted">Every Stripe event Coverline received and every call it made, newest first.</p>
      </div>

      <form className="flex flex-wrap items-end gap-3 rounded-md border border-line bg-surface p-3">
        {selects.map(({ name, values }) => (
          <label key={name} className="space-y-1.5">
            <span className="block text-label text-ink-muted">{words(name)}</span>
            <select name={name} defaultValue={filter[name] ?? ""} className="h-9 min-w-36 rounded-sm border border-line-strong bg-surface px-2.5 text-sm">
              <option value="">All</option>
              {values.map((v) => (
                <option key={v} value={v}>
                  {words(v)}
                </option>
              ))}
            </select>
          </label>
        ))}
        <Button type="submit" variant="outline">
          Filter
        </Button>
        {filtered && (
          <Button asChild variant="ghost">
            <Link href="/broker/integrations">Clear</Link>
          </Button>
        )}
      </form>

      {events.length === 0 ? (
        <EmptyState icon={<Inbox />}>{filtered ? "No events match these filters." : "No integration events yet."}</EmptyState>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Provider</TableHead>
              <TableHead>Direction</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>External ID</TableHead>
              <TableHead>Outcome</TableHead>
              <TableHead>For</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {events.map((e) => (
              <TableRow key={e.id} className="align-top">
                <TableCell className="text-ink-muted">{formatMoment(e.lastReceivedAt)}</TableCell>
                <TableCell className="font-medium">{words(e.provider)}</TableCell>
                <TableCell>
                  <span className="inline-flex items-center gap-1.5 text-ink-muted [&_svg]:size-3.5">
                    {e.direction === "inbound" ? <ArrowDownLeft /> : <ArrowUpRight />}
                    {words(e.direction)}
                  </span>
                </TableCell>
                <TableCell className="space-y-1">
                  <div className="font-mono text-xs">{e.type}</div>
                  <details className="text-xs">
                    <summary className="cursor-pointer text-brand">JSON</summary>
                    <pre className="mt-1 max-h-96 max-w-sm overflow-auto rounded-sm border border-line bg-paper p-2 font-mono">{JSON.stringify(e.payload, null, 2)}</pre>
                  </details>
                </TableCell>
                <TableCell className="max-w-56 truncate font-mono text-xs text-ink-muted" title={e.externalId}>
                  {e.externalId}
                </TableCell>
                <TableCell className="space-y-1 whitespace-normal">
                  {e.outcome && <StatusBadge status={e.outcome} label={words(e.outcome)} />}
                  {e.deliveryCount > 1 && (
                    <div className="text-xs whitespace-nowrap text-ink-muted">
                      {e.direction === "inbound" ? `duplicates ignored: ${e.deliveryCount - 1}` : `sent ${e.deliveryCount} times`}
                    </div>
                  )}
                  {e.error && <div className="max-w-64 text-xs text-status-failed">{e.error}</div>}
                </TableCell>
                <TableCell className="max-w-48 truncate">
                  {e.link && (
                    <Link href={`/broker/policies/${e.link.policyId}`} className="text-brand hover:underline" title={e.link.label}>
                      {e.link.label}
                    </Link>
                  )}
                </TableCell>
                <TableCell>{e.provider === "stripe" && e.direction === "inbound" && <ReplayButton eventId={e.id} />}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
