"use client";

import { CreditCard } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { payByCard } from "@/server/actions/paymentActions";

export function PayByCardButton({ policyId }: { policyId: string }) {
  const [state, action, pending] = useActionState(payByCard.bind(null, policyId), null);
  return (
    <form action={action} className="space-y-2">
      <Button type="submit" size="lg" disabled={pending}>
        <CreditCard />
        {pending ? "Opening Stripe…" : "Pay by card"}
      </Button>
      {state && !state.ok && (
        <p role="alert" className="text-sm text-status-failed">
          {state.error.message}
        </p>
      )}
    </form>
  );
}
