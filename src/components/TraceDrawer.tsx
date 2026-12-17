"use client";

import { useRef, type ReactNode } from "react";
import { Money } from "@/components/Money";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Trace } from "@/server/services/traceService";

const inWords = (cents: number) => (cents < 0 ? `Credit ${formatMoney(-cents)}` : `Amount due ${formatMoney(cents)}`);

/** One statement line explained: the broker's trace drawer, or the policyholder's "Why this amount?". */
export function TraceDrawer({ trace, children, className }: { trace: Trace; children: ReactNode; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const broker = trace.displayId !== null;

  return (
    <>
      <button type="button" onClick={() => dialog.current!.showModal()} className={cn("cursor-pointer text-left hover:underline", className)}>
        {children}
      </button>
      <dialog
        ref={dialog}
        onClick={(e) => e.target === dialog.current && dialog.current.close()} // a click on the backdrop closes it
        className="fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-full max-w-md overflow-y-auto border-l bg-background p-0 text-foreground shadow-lg backdrop:bg-black/40"
      >
        <div className="space-y-5 p-6">
          <header className="space-y-1">
            <p className="text-sm text-muted-foreground">{broker ? `${trace.displayId} · Trace` : "Why this amount?"}</p>
            <h2 className="text-lg font-semibold">{trace.title}</h2>
            <Money cents={trace.amountCents} signed className="text-2xl font-semibold" />
          </header>

          <p>{trace.sentence}</p>

          {trace.formula && <p className="rounded-md bg-muted px-3 py-2 font-mono text-sm tabular-nums">{trace.formula}</p>}

          {trace.facts.length > 0 && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {trace.facts.map((f) => (
                <div key={f.label} className="contents">
                  <dt className="text-muted-foreground">{f.label}</dt>
                  <dd className={cn("break-words", (f.label === "Stripe" || f.label === "Mailtrap") && "font-mono")}>{f.value}</dd>
                </div>
              ))}
            </dl>
          )}

          <div className="rounded-md border p-3 text-sm">
            <p className="text-muted-foreground">Balance</p>
            <p className="tabular-nums">
              {broker ? (
                <>
                  Before <Money cents={trace.balanceBeforeCents} /> → after <Money cents={trace.balanceAfterCents} />
                </>
              ) : (
                <>
                  Before: {inWords(trace.balanceBeforeCents)}. After: {inWords(trace.balanceAfterCents)}.
                </>
              )}
            </p>
          </div>

          <div className="flex justify-end">
            <Button type="button" variant="ghost" onClick={() => dialog.current!.close()}>
              Close
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
