"use client";

import { ArrowRight, X } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { Money, balanceTone } from "@/components/Money";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Trace } from "@/server/services/traceService";

const inWords = (cents: number) => (cents === 0 ? "Paid up" : `${balanceTone(cents).label} ${formatMoney(Math.abs(cents))}`);

/** One statement line explained: the broker's trace drawer, or the policyholder's "Why this amount?". */
export function TraceDrawer({ trace, children, className }: { trace: Trace; children: ReactNode; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const broker = trace.displayId !== null;

  return (
    <>
      <button type="button" onClick={() => dialog.current!.showModal()} className={cn("cursor-pointer text-left", className)}>
        {children}
      </button>
      <dialog
        ref={dialog}
        onClick={(e) => e.target === dialog.current && dialog.current.close()} // a click on the backdrop closes it
        className="fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-full max-w-md overflow-y-auto border-l border-line bg-surface p-0 text-ink shadow-overlay"
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div className="space-y-1">
            <p className={cn("text-xs text-ink-muted", broker && "font-mono")}>{broker ? `${trace.displayId} · Trace` : "Why this amount?"}</p>
            <h2 className="text-heading">{trace.title}</h2>
          </div>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={() => dialog.current!.close()}>
            <X />
          </Button>
        </div>

        <div className="space-y-6 p-6">
          <Money cents={trace.amountCents} signed className="block text-amount" />

          <p className="text-sm leading-relaxed">{trace.sentence}</p>

          {trace.formula && (
            <div className="space-y-1.5">
              <p className="text-label text-ink-muted">How it was worked out</p>
              <p className="rounded-md border border-line bg-paper px-3 py-2.5 font-mono text-sm tabular-nums">{trace.formula}</p>
            </div>
          )}

          {trace.facts.length > 0 && (
            <dl className="divide-y divide-line rounded-md border border-line text-sm">
              {trace.facts.map((f) => (
                <div key={f.label} className="grid grid-cols-[6.5rem_1fr] gap-3 px-3 py-2">
                  <dt className="text-ink-muted">{f.label}</dt>
                  <dd className={cn("min-w-0 break-words", (f.label === "Stripe" || f.label === "Mailtrap") && "font-mono text-xs leading-5")}>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}

          <div className="space-y-1.5">
            <p className="text-label text-ink-muted">Balance</p>
            {broker ? (
              <p className="flex items-center gap-3 rounded-md border border-line px-3 py-2.5 text-sm">
                <Money cents={trace.balanceBeforeCents} />
                <ArrowRight className="size-4 text-ink-muted" strokeWidth={1.75} />
                <Money cents={trace.balanceAfterCents} className="text-base" />
              </p>
            ) : (
              <p className="rounded-md border border-line px-3 py-2.5 text-sm">
                Before: {inWords(trace.balanceBeforeCents)}. After: {inWords(trace.balanceAfterCents)}.
              </p>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}
