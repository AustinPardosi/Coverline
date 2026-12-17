"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/server/actions/result";

type Props = { action: () => Promise<ActionResult<unknown>>; label: string; pendingLabel: string; size?: "sm" | "default" };

/** One click runs a bound Server Action; a refusal shows its plain-English message beside the button. */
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
    </form>
  );
}
