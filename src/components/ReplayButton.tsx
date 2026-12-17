"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { replayEvent } from "@/server/actions/eventActions";

export function ReplayButton({ eventId }: { eventId: string }) {
  const [state, action, pending] = useActionState(replayEvent.bind(null, eventId), null);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Replaying…" : "Replay"}
      </Button>
      {state && (
        <span role="status" className={state.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>
          {state.ok ? `Replayed: ${state.data.outcome.replace(/_/g, " ")}` : state.error.message}
        </span>
      )}
    </form>
  );
}
