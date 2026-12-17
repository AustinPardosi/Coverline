import { ArrowLeft, Ban, CircleCheck, CircleX, Clock } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { requireRole } from "@/server/auth/guards";
import { getPaymentForCustomer } from "@/server/services/paymentService";

const MESSAGE = {
  open: "Stripe is confirming your payment. This page refreshes by itself.",
  pending: "Your payment is processing. Your balance changes once it clears.",
  succeeded: "Thank you, your payment was received.",
  failed: "Your payment did not go through.",
  canceled: "This payment was canceled. Nothing was charged.",
} as const;

const ICON = {
  open: { icon: Clock, className: "bg-paper text-status-pending" },
  pending: { icon: Clock, className: "bg-paper text-status-pending" },
  succeeded: { icon: CircleCheck, className: "bg-brand-tint text-status-paid" },
  failed: { icon: CircleX, className: "bg-status-failed/10 text-status-failed" },
  canceled: { icon: Ban, className: "bg-paper text-ink-muted" },
} as const;

/** Where Stripe Checkout sends the policyholder back. The webhook, not this page, records the payment. */
export default async function Page({ searchParams }: PageProps<"/account/payments/return">) {
  const session = await requireRole("policyholder");
  const { payment: paymentId } = await searchParams;
  const row = typeof paymentId === "string" && session.customerId ? await getPaymentForCustomer(paymentId, session.customerId) : null;
  if (!row) notFound();
  const { payment, policyNumber } = row;
  const { icon: Icon, className } = ICON[payment.status];

  return (
    <div className="mx-auto max-w-md space-y-6 rounded-md border border-line bg-surface p-8 text-center">
      {payment.status === "open" && <meta httpEquiv="refresh" content="3" />}
      <span className={cn("mx-auto flex size-12 items-center justify-center rounded-full", className)}>
        <Icon className="size-6" strokeWidth={1.75} />
      </span>
      <div className="space-y-2">
        <h1 className="text-heading">
          Your payment of {formatMoney(payment.amountCents)} for policy <span className="font-mono">{policyNumber}</span>
        </h1>
        <p role="status">{MESSAGE[payment.status]}</p>
        {payment.failureMessage && <p className="text-sm text-ink-muted">Stripe said: {payment.failureMessage}</p>}
      </div>
      <Button asChild variant="outline">
        <Link href={`/account/policies/${payment.policyId}`}>
          <ArrowLeft />
          Back to your policy
        </Link>
      </Button>
    </div>
  );
}
