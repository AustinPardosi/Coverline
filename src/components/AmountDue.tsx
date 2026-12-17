import { Clock } from "lucide-react";
import { Money, balanceTone } from "@/components/Money";
import { PayByBankForm } from "@/components/PayByBankForm";
import { PayByCardButton } from "@/components/PayByCardButton";
import { RefreshWhilePending } from "@/components/RefreshWhilePending";
import { formatMoment, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

type Pending = { id: string; amountCents: number; method: string | null; createdAt: Date };

/** The policyholder's money block: Amount due, Credit or Paid up, the Pay buttons while something is payable, and payments still settling. */
export function AmountDue({ policyId, balanceCents, payableNowCents, pendingPayments }: { policyId: string; balanceCents: number; payableNowCents: number; pendingPayments: Pending[] }) {
  const tone = balanceTone(balanceCents);
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className={cn("text-label", tone.className)}>{tone.label}</p>
        <Money cents={Math.abs(balanceCents)} className={cn("block text-amount", tone.className)} />
        {balanceCents === 0 && pendingPayments.length === 0 && <p className="text-sm text-ink-muted">Nothing to pay right now.</p>}
        {balanceCents < 0 && <p className="text-sm text-ink-muted">This is money owed back to you.</p>}
      </div>
      {payableNowCents > 0 && (
        <div className="space-y-3">
          {pendingPayments.length > 0 && <p className="text-sm">You can pay {formatMoney(payableNowCents)} now.</p>}
          <div className="flex flex-wrap items-start gap-3">
            <PayByCardButton policyId={policyId} />
            <PayByBankForm policyId={policyId} />
          </div>
        </div>
      )}
      {pendingPayments.length > 0 && (
        <div aria-label="Payments in progress" className="flex gap-3 rounded-md border border-dashed border-line-strong/60 bg-paper p-3 text-sm">
          <RefreshWhilePending />
          <Clock className="mt-0.5 size-4 shrink-0 text-ink-muted" strokeWidth={1.75} />
          <div className="space-y-1">
            <p className="font-medium">Payment in progress</p>
            {pendingPayments.map((p) => (
              <p key={p.id} className="text-ink-muted">
                {formatMoney(p.amountCents)} {p.method === "us_bank_account" ? "by bank" : "by card"}, started {formatMoment(p.createdAt)}. Bank payments can take a few
                days; until then there is nothing more to pay for it. This page updates by itself when it clears.
              </p>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
