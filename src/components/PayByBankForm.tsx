"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { payByBank } from "@/server/actions/paymentActions";

/** Test mode: the policyholder picks how Stripe's test bank account behaves. */
export function PayByBankForm({ policyId }: { policyId: string }) {
  const [state, action, pending] = useActionState(payByBank.bind(null, policyId), null);
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="testOutcome" className="text-sm text-muted-foreground">
          Test bank account
        </label>
        <select id="testOutcome" name="testOutcome" defaultValue="success" className="h-9 rounded-md border bg-background px-2 text-sm">
          <option value="success">Succeeds</option>
          <option value="processing">Stays pending</option>
          <option value="insufficient_funds">Insufficient funds</option>
        </select>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Starting bank payment…" : "Pay by bank (test)"}
        </Button>
      </div>
      {state && !state.ok && (
        <p role="alert" className="text-sm text-destructive">
          {state.error.message}
        </p>
      )}
    </form>
  );
}
