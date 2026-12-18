"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { acceptDispute, submitDisputeEvidence } from "@/server/actions/paymentActions";

/** A dispute waiting for an answer: send evidence to the card issuer, or accept it. Both go through Stripe. */
export function DisputeResponse({ paymentId, policyNumber }: { paymentId: string; policyNumber: string }) {
  const [sent, send, sending] = useActionState(submitDisputeEvidence.bind(null, paymentId), null);
  const [accepted, accept, accepting] = useActionState(acceptDispute.bind(null, paymentId), null);
  const error = [sent, accepted].find((s) => s && !s.ok);
  const busy = sending || accepting;
  return (
    <div className="flex min-w-64 flex-col gap-1.5">
      <form action={send} className="flex flex-col gap-1.5">
        <label htmlFor={`evidence-${paymentId}`} className="text-xs text-ink-muted">
          Evidence for the card issuer (test mode: <span className="font-mono">winning_evidence</span> or <span className="font-mono">losing_evidence</span> decides it)
        </label>
        <textarea
          id={`evidence-${paymentId}`}
          name="text"
          required
          rows={2}
          defaultValue={`Policy ${policyNumber} was issued to the cardholder's business and is in force; its declarations were emailed at issue.`}
          className="rounded-sm border border-line-strong bg-surface px-2 py-1 text-xs text-ink"
        />
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={busy}>
            {sending ? "Sending…" : "Submit evidence"}
          </Button>
          <Button type="submit" size="sm" variant="outline" formAction={accept} formNoValidate disabled={busy}>
            {accepting ? "Accepting…" : "Accept dispute"}
          </Button>
        </div>
      </form>
      {error && !error.ok && (
        <span role="alert" className="text-xs text-status-failed">
          {error.error.message}
        </span>
      )}
    </div>
  );
}
