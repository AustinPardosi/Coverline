"use client";

import { Landmark } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { payByBank } from "@/server/actions/paymentActions";

/** Test mode: the policyholder picks how Stripe's test bank account behaves. */
export function PayByBankForm({ policyId }: { policyId: string }) {
  const [state, action, pending] = useActionState(payByBank.bind(null, policyId), null);
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="lg" variant="outline" disabled={pending}>
          <Landmark />
          {pending ? "Starting bank payment…" : "Pay by bank"}
        </Button>
        <label className="flex items-center gap-2 text-xs text-ink-muted">
          Test account
          <select name="testOutcome" defaultValue="success" className="h-8 rounded-sm border border-line-strong bg-surface px-2 text-sm text-ink">
            <option value="success">Succeeds</option>
            <option value="processing">Stays pending</option>
            <option value="insufficient_funds">Insufficient funds</option>
          </select>
        </label>
      </div>
      {state && !state.ok && (
        <p role="alert" className="text-sm text-status-failed">
          {state.error.message}
        </p>
      )}
    </form>
  );
}
