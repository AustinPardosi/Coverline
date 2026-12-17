"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { MoneyPreview } from "@/components/MoneyPreview";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/server/actions/result";
import type { MoneyPreview as Preview } from "@/server/services/policyService";

type Props = {
  trigger: string;
  title: string;
  confirmLabel: string;
  children: ReactNode; // the form's fields
  preview: (formData: FormData) => Promise<ActionResult<Preview>>;
  confirm: (formData: FormData) => Promise<ActionResult<unknown>>; // receives expectedNetCents (and expectedRefundCents) too
  defaultOpen?: boolean; // opened by an AI suggestion, fields pre-filled
};

/**
 * Every money action: form → Preview (writes nothing) → Confirm with the previewed net (and refund).
 * Editing a field that changes money drops the preview, so what is confirmed is always what was shown. The reason does not change
 * money, so it can be typed after Preview; every field (reason included) must be valid before Preview and Confirm.
 */
export function MoneyDialog({ trigger, title, confirmLabel, children, preview, confirm, defaultOpen = false }: Props) {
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
      <Button variant="outline" onClick={() => dialog.current!.showModal()}>
        {trigger}
      </Button>
      <dialog ref={dialog} onClose={reset} className="m-auto w-full max-w-lg rounded-lg border bg-background p-0 text-foreground shadow-lg backdrop:bg-black/40">
        <form ref={form} onChange={(e) => (e.nativeEvent.target as HTMLInputElement).name !== "reason" && setShown(null)} onSubmit={(e) => e.preventDefault()} className="space-y-4 p-6">
          <h2 className="text-lg font-semibold">{title}</h2>
          <fieldset disabled={pending} className="space-y-4">
            {children}
          </fieldset>
          {shown && <MoneyPreview preview={shown} />}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => dialog.current!.close()}>
              Close
            </Button>
            {shown ? (
              <Button type="button" disabled={pending} onClick={() => run("confirm")}>
                {pending && step === "confirm" ? "Posting…" : confirmLabel}
              </Button>
            ) : (
              <Button type="button" variant="outline" disabled={pending} onClick={() => run("preview")}>
                {pending && step === "preview" ? "Previewing…" : "Preview"}
              </Button>
            )}
          </div>
        </form>
      </dialog>
    </>
  );
}
