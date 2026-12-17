import { Badge } from "@/components/ui/badge";

const VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  active: "default",
  live: "default",
  succeeded: "default",
  processed: "default",
  already_applied: "secondary",
  captured: "default",
  pending: "secondary",
  open: "secondary",
  queued: "secondary",
  sent: "secondary",
  failed: "destructive",
  error: "destructive",
  cancelled: "outline",
  canceled: "outline",
  replaced: "outline",
};

/** A status as a word, never colour alone. */
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge variant={VARIANT[status] ?? "outline"}>{label ?? status.charAt(0).toUpperCase() + status.slice(1)}</Badge>;
}
