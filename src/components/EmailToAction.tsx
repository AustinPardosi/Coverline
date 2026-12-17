"use client";

import { Sparkles } from "lucide-react";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { suggestFromNote } from "@/server/actions/aiActions";

/**
 * Paste a customer's note; AI pre-fills the matching money dialog. The broker still previews and confirms. Opened from a
 * policyholder's change request, the note starts as their words, and confirming the dialog closes the request as done.
 */
export function EmailToAction({ policyId, request }: { policyId: string; request?: { id: string; displayId: string; message: string } | null }) {
  const [note, setNote] = useState(request?.message ?? "");
  const [state, action, pending] = useActionState(suggestFromNote.bind(null, policyId), null);
  return (
    <form action={action} id="email-to-action" className="scroll-mt-20 rounded-md border border-line bg-surface">
      {request && <input type="hidden" name="changeRequestId" value={request.id} />}
      <label className="block space-y-3 p-4">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-2 font-medium">
            <span className="flex size-6 items-center justify-center rounded-sm bg-brand-tint text-brand">
              <Sparkles className="size-3.5" strokeWidth={1.75} />
            </span>
            Email to action
          </span>
          <span className="text-sm text-ink-muted">
            Paste a customer&apos;s email or call note. AI can pre-fill <strong className="font-medium text-ink">Add coverage</strong>,{" "}
            <strong className="font-medium text-ink">Correct effective date</strong>, <strong className="font-medium text-ink">Remove Cyber</strong>,{" "}
            <strong className="font-medium text-ink">Change limits</strong> or <strong className="font-medium text-ink">Cancel policy</strong>; renewals and refunds
            use the buttons above. You still preview and confirm.
            {request && (
              <>
                {" "}
                From change request <span className="font-mono text-ink">{request.displayId}</span>: confirming the change closes it.
              </>
            )}
          </span>
        </span>
        <textarea
          name="note"
          rows={2}
          required
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Acme confirmed Cyber actually started on Feb 22, see signed application"
          className="block w-full resize-y rounded-sm border border-line-strong bg-surface px-3 py-2 text-sm placeholder:text-ink-muted/70"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3 border-t border-line bg-paper/50 px-4 py-2.5">
        <Button type="submit" variant="secondary" size="sm" disabled={pending}>
          <Sparkles />
          {pending ? "Reading the note…" : "Suggest action"}
        </Button>
        {state && !state.ok && (
          <p role="alert" className={state.error.code === "unclear" ? "text-sm text-ink-muted" : "text-sm text-status-failed"}>
            {state.error.message}
          </p>
        )}
      </div>
    </form>
  );
}
