"use client";

import { Sparkles, X } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { suggestFromNote } from "@/server/actions/aiActions";

/**
 * Paste a customer's note; AI pre-fills the matching money dialog. The broker still previews and confirms. Opened from a
 * policyholder's change request, it opens by itself with their words, and confirming the change closes the request as done.
 */
export function EmailToAction({ policyId, request }: { policyId: string; request?: { id: string; displayId: string; message: string } | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState(request?.message ?? "");
  const [state, action, pending] = useActionState(suggestFromNote.bind(null, policyId), null);
  useEffect(() => {
    if (request && !dialog.current!.open) dialog.current!.showModal();
  }, [request]);

  return (
    <>
      <Button variant="secondary" onClick={() => dialog.current!.showModal()}>
        <Sparkles />
        Email to action
      </Button>
      <dialog ref={dialog} className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-md border border-line bg-surface p-0 text-ink shadow-overlay">
        <form action={action}>
          {request && <input type="hidden" name="changeRequestId" value={request.id} />}
          <div className="flex items-center justify-between gap-4 border-b border-line px-6 py-4">
            <h2 className="flex items-center gap-2 text-heading">
              <Sparkles className="size-4 text-brand" strokeWidth={1.75} />
              Email to action
            </h2>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={() => dialog.current!.close()}>
              <X />
            </Button>
          </div>
          <div className="space-y-3 px-6 py-5">
            <p className="text-sm text-ink-muted">
              Paste a customer&apos;s email or call note. AI picks the action (add coverage, a date correction, a limit change, removing Cyber or a
              cancellation) and opens its form pre-filled.
            </p>
            {request && (
              <p className="rounded-md bg-brand-tint px-3 py-2 text-sm">
                From change request <span className="font-mono">{request.displayId}</span>: confirming the change closes it.
              </p>
            )}
            <textarea
              name="note"
              aria-label="Customer's note"
              rows={5}
              required
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Acme confirmed Cyber actually started on Feb 22, see signed application"
              className="block w-full resize-y rounded-sm border border-line-strong bg-surface px-3 py-2 text-sm placeholder:text-ink-muted/70"
            />
            {state && !state.ok && (
              <p role="alert" className={state.error.code === "unclear" ? "text-sm text-ink-muted" : "text-sm text-status-failed"}>
                {state.error.message}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line bg-paper/60 px-6 py-3">
            <p className="text-xs text-ink-muted">You still preview and confirm.</p>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => dialog.current!.close()}>
                Close
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Reading the note…" : "Suggest action"}
              </Button>
            </div>
          </div>
        </form>
      </dialog>
    </>
  );
}
