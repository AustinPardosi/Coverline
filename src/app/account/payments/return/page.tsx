import Link from "next/link";
import { notFound } from "next/navigation";
import { formatMoney } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { getPaymentForCustomer } from "@/server/services/paymentService";

const MESSAGE = {
  open: "Stripe is confirming your payment. This page refreshes by itself.",
  pending: "Your payment is processing. Your balance changes once it clears.",
  succeeded: "Thank you, your payment was received.",
  failed: "Your payment did not go through.",
  canceled: "This payment was canceled. Nothing was charged.",
} as const;

/** Where Stripe Checkout sends the policyholder back. The webhook, not this page, records the payment. */
export default async function Page({ searchParams }: PageProps<"/account/payments/return">) {
  const session = await requireRole("policyholder");
  const { payment: paymentId } = await searchParams;
  const row = typeof paymentId === "string" && session.customerId ? await getPaymentForCustomer(paymentId, session.customerId) : null;
  if (!row) notFound();
  const { payment, policyNumber } = row;

  return (
    <div className="space-y-3">
      {payment.status === "open" && <meta httpEquiv="refresh" content="3" />}
      <h1 className="text-xl font-semibold">
        Payment {payment.displayId}: {formatMoney(payment.amountCents)} for {policyNumber}
      </h1>
      <p role="status">{MESSAGE[payment.status]}</p>
      {payment.failureMessage && <p className="text-sm text-muted-foreground">Stripe said: {payment.failureMessage}</p>}
      <Link href={`/account/policies/${payment.policyId}`} className="text-sm underline">
        Back to your policy
      </Link>
    </div>
  );
}
