import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Money in IBM Plex Mono, tabular figures; `signed` for ledger lines. Align it right in its column. */
export function Money({ cents, signed = false, className }: { cents: number; signed?: boolean; className?: string }) {
  return <span className={cn("font-mono font-medium tabular-nums whitespace-nowrap", className)}>{formatMoney(cents, { signed })}</span>;
}

/** A balance by its sign: the word to show with it and its colour. */
export function balanceTone(cents: number): { label: string; className: string } {
  if (cents > 0) return { label: "Amount due", className: "text-status-due" };
  if (cents < 0) return { label: "Credit", className: "text-status-credit" };
  return { label: "Paid up", className: "text-status-paid" };
}
