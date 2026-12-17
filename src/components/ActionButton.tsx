"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/server/actions/result";

type Props = { action: () => Promise<ActionResult<unknown>>; label: string; pendingLabel: string; size?: "sm" | "default" };

/** One click runs a bound Server Action; a refusal (or a message the action returns) shows beside the button. */
export function ActionButton({ action, label, pendingLabel, size = "default" }: Props) {
  const [state, run, pending] = useActionState(action, null);
  return (
    <form action={run} className="flex items-center justify-end gap-2">
      <Button type="submit" size={size} variant="outline" disabled={pending}>
        {pending ? pendingLabel : label}
      </Button>
      {state && !state.ok && (
        <span role="alert" className="text-xs text-destructive">
          {state.error.message}
        </span>
      )}
      {state?.ok && typeof state.data === "string" && (
        <span role="status" className="text-xs text-muted-foreground">
          {state.data}
        </span>
      )}
    </form>
  );
}
