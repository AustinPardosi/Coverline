import { cn } from "@/lib/utils";

type Tone = "paid" | "pending" | "failed" | "neutral";

const TONE: Record<string, Tone> = {
  active: "paid",
  live: "paid",
  succeeded: "paid",
  done: "paid",
  processed: "paid",
  captured: "paid",
  already_applied: "pending",
  pending: "pending",
  open: "pending",
  queued: "pending",
  sent: "pending",
  failed: "failed",
  error: "failed",
  // card disputes (Stripe's statuses)
  needs_response: "failed",
  warning_needs_response: "failed",
  lost: "failed",
  under_review: "pending",
  warning_under_review: "pending",
  won: "paid",
};

// Pending gets a hollow dot so it never reads as done; neutral (cancelled, replaced, ignored) has no dot.
const STYLE: Record<Tone, string> = {
  paid: "border-current/40 text-status-paid",
  pending: "border-current/40 text-status-pending [&>i]:bg-transparent [&>i]:ring-1 [&>i]:ring-current",
  failed: "border-current/40 text-status-failed",
  neutral: "border-line-strong/50 text-ink-muted [&>i]:hidden",
};

/** A status as a pill: dot and word in the status colour on surface, never colour alone. */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <span className={cn("inline-flex h-5 w-fit shrink-0 items-center gap-1.5 rounded-full border bg-surface px-2 text-label whitespace-nowrap", STYLE[TONE[status] ?? "neutral"])}>
      <i aria-hidden className="size-1.5 rounded-full bg-current" />
      {label ?? status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}
