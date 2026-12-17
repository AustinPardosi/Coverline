"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { payByCard } from "@/server/actions/paymentActions";

export function PayByCardButton({ policyId }: { policyId: string }) {
  const [state, action, pending] = useActionState(payByCard.bind(null, policyId), null);
  return (
    <form action={action} className="space-y-2">
      <Button type="submit" disabled={pending}>
        {pending ? "Opening Stripe…" : "Pay by card"}
      </Button>
      {state && !state.ok && (
        <p role="alert" className="text-sm text-destructive">
          {state.error.message}
        </p>
      )}
    </form>
  );
}
