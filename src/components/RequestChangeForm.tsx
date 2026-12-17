"use client";

import { Send } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { requestChange } from "@/server/actions/changeRequestActions";

/** The policyholder asks their broker for a change in their own words. */
export function RequestChangeForm({ policyId }: { policyId: string }) {
  const [state, action, pending] = useActionState(requestChange.bind(null, policyId), null);
  return (
    <form action={action} className="space-y-3">
      <textarea
        name="message"
        rows={3}
        required
        aria-label="What would you like to change?"
        placeholder="e.g. Our new customer contract needs $2M per occurrence from Jul 1."
        className="block w-full resize-y rounded-sm border border-line-strong bg-surface px-3 py-2 text-sm placeholder:text-ink-muted/70"
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          <Send />
          {pending ? "Sending…" : "Send to your broker"}
        </Button>
        {state?.ok && (
          <p role="status" className="text-sm text-status-paid">
            Sent as {state.data.displayId}. Your broker&apos;s answer will show below.
          </p>
        )}
        {state && !state.ok && (
          <p role="alert" className="text-sm text-status-failed">
            {state.error.message}
          </p>
        )}
      </div>
    </form>
  );
}
