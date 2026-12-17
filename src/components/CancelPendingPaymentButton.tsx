"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { cancelPendingPayment } from "@/server/actions/paymentActions";

export function CancelPendingPaymentButton({ paymentId }: { paymentId: string }) {
  const [state, action, pending] = useActionState(cancelPendingPayment.bind(null, paymentId), null);
  return (
    <form action={action} className="flex items-center justify-end gap-2">
      {state && !state.ok && (
        <span role="alert" className="text-xs text-status-failed">
          {state.error.message}
        </span>
      )}
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Cancelling…" : "Cancel pending payment"}
      </Button>
    </form>
  );
}
