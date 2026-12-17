"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { replayEvent } from "@/server/actions/eventActions";

/** Replays a stored Stripe event; the result wraps under the button so the log table keeps its width. */
export function ReplayButton({ eventId }: { eventId: string }) {
  const [state, action, pending] = useActionState(replayEvent.bind(null, eventId), null);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Replaying…" : "Replay"}
      </Button>
      {state && (
        <span role="status" className={cn("w-40 text-right text-xs whitespace-normal", state.ok ? "text-ink-muted" : "text-status-failed")}>
          {state.ok ? state.data.message : state.error.message}
        </span>
      )}
    </form>
  );
}
