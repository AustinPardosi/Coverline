import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Money in tabular figures; `signed` for ledger lines. Align it right in its column. */
export function Money({ cents, signed = false, className }: { cents: number; signed?: boolean; className?: string }) {
  return <span className={cn("tabular-nums whitespace-nowrap", className)}>{formatMoney(cents, { signed })}</span>;
}
