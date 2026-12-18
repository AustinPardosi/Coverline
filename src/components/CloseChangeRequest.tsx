"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { resolveChangeRequest } from "@/server/actions/changeRequestActions";

/** Close a change request: done once the change is made, or declined with a note the policyholder reads. */
export function CloseChangeRequest({ policyId, requestId }: { policyId: string; requestId: string }) {
  const [state, action, pending] = useActionState(resolveChangeRequest.bind(null, policyId, requestId), null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <Input name="note" aria-label="Note for the policyholder" placeholder="Note for the policyholder (needed to decline)" className="h-8 max-w-xs text-sm" />
      <Button type="submit" name="outcome" value="done" variant="outline" size="sm" disabled={pending}>
        Mark done
      </Button>
      <Button type="submit" name="outcome" value="declined" variant="ghost" size="sm" disabled={pending}>
        Decline
      </Button>
      {state && !state.ok && (
        <p role="alert" className="text-sm text-status-failed">
          {state.error.message}
        </p>
      )}
    </form>
  );
}
