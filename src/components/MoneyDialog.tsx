"use client";

import { CircleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { MoneyPreview } from "@/components/MoneyPreview";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/result";
import type { MoneyPreview as Preview } from "@/server/services/policyService";

type Props = {
  trigger: ReactNode;
  title: string;
  confirmLabel: string;
  children: ReactNode; // the form's fields
  preview: (formData: FormData) => Promise<ActionResult<Preview>>;
  confirm: (formData: FormData) => Promise<ActionResult<unknown>>; // receives expectedNetCents (and expectedRefundCents) too
  defaultOpen?: boolean; // opened by an AI suggestion, fields pre-filled
  danger?: boolean; // cancelling: the trigger and Confirm read as destructive
};

/**
 * Every money action: form → Preview (writes nothing) → Confirm with the previewed net (and refund).
 * Editing a field that changes money drops the preview, so what is confirmed is always what was shown. The reason does not change
 * money, so it can be typed after Preview; every field (reason included) must be valid before Preview and Confirm.
 */
export function MoneyDialog({ trigger, title, confirmLabel, children, preview, confirm, defaultOpen = false, danger = false }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [shown, setShown] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [step, setStep] = useState<"preview" | "confirm" | null>(null);

  useEffect(() => {
    if (defaultOpen && !dialog.current!.open) dialog.current!.showModal();
  }, [defaultOpen]);

  const reset = () => {
    setShown(null);
    setError(null);
  };
  const run = (which: "preview" | "confirm") => {
    if (!form.current!.reportValidity()) return; // e.g. no reason yet: the browser says which field
    start(async () => {
      setStep(which);
      setError(null);
      const data = new FormData(form.current!);
      if (which === "preview") {
        const result = await preview(data);
        if (result.ok) setShown(result.data);
        else setError(result.error.message);
        return;
      }
      data.set("expectedNetCents", String(shown!.netCents));
      if (shown!.refundCents !== undefined) data.set("expectedRefundCents", String(shown!.refundCents));
      const result = await confirm(data);
      if (result.ok) {
        form.current!.reset();
        reset();
        dialog.current!.close();
      } else {
        setShown(null); // e.g. "Policy changed, preview again."
        setError(result.error.message);
      }
    });
  };

  return (
    <>
      <Button variant="outline" onClick={() => dialog.current!.showModal()} className={cn(danger && "text-status-failed hover:text-status-failed")}>
        {trigger}
      </Button>
      <dialog ref={dialog} onClose={reset} className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-md border border-line bg-surface p-0 text-ink shadow-overlay">
        <form ref={form} onChange={(e) => (e.nativeEvent.target as HTMLInputElement).name !== "reason" && setShown(null)} onSubmit={(e) => e.preventDefault()}>
          <div className="flex items-center justify-between gap-4 border-b border-line px-6 py-4">
            <h2 className="text-heading">{title}</h2>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={() => dialog.current!.close()}>
              <X />
            </Button>
          </div>
          <div className="space-y-5 px-6 py-5">
            <fieldset disabled={pending} className="space-y-4">
              {children}
            </fieldset>
            {shown && <MoneyPreview preview={shown} />}
            {error && (
              <p role="alert" className="flex items-start gap-2 rounded-md border border-status-failed/30 bg-status-failed/5 px-3 py-2 text-sm text-status-failed">
                <CircleAlert className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
                {error}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-line bg-paper/60 px-6 py-3">
            <p className="text-xs text-ink-muted">{shown ? "Check every line, then confirm." : "Preview writes nothing."}</p>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => dialog.current!.close()}>
                Close
              </Button>
              {shown ? (
                <Button type="button" variant={danger ? "destructive" : "default"} disabled={pending} onClick={() => run("confirm")}>
                  {pending && step === "confirm" ? "Posting…" : confirmLabel}
                </Button>
              ) : (
                <Button type="button" disabled={pending} onClick={() => run("preview")}>
                  {pending && step === "preview" ? "Previewing…" : "Preview"}
                </Button>
              )}
            </div>
          </div>
        </form>
      </dialog>
    </>
  );
}
