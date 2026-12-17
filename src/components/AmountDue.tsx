import { Money } from "@/components/Money";
import { PayByBankForm } from "@/components/PayByBankForm";
import { PayByCardButton } from "@/components/PayByCardButton";
import { formatMoment, formatMoney } from "@/lib/format";

type Pending = { id: string; amountCents: number; method: string | null; createdAt: Date };

/** The policyholder's money block: Amount due or Credit, the Pay buttons while something is payable, and payments still settling. */
export function AmountDue({ policyId, balanceCents, payableNowCents, pendingPayments }: { policyId: string; balanceCents: number; payableNowCents: number; pendingPayments: Pending[] }) {
  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm text-muted-foreground">{balanceCents < 0 ? "Credit" : "Amount due"}</p>
        <Money cents={Math.abs(balanceCents)} className="text-3xl font-semibold" />
      </div>
      {payableNowCents > 0 && (
        <div className="space-y-3">
          {pendingPayments.length > 0 && <p className="text-sm">You can pay {formatMoney(payableNowCents)} now.</p>}
          <PayByCardButton policyId={policyId} />
          <PayByBankForm policyId={policyId} />
        </div>
      )}
      {pendingPayments.length > 0 && (
        <div aria-label="Payments in progress" className="space-y-1 rounded-lg border border-dashed p-3 text-sm">
          <p className="font-medium">Payment in progress</p>
          {pendingPayments.map((p) => (
            <p key={p.id}>
              {formatMoney(p.amountCents)} {p.method === "us_bank_account" ? "by bank" : "by card"}, started {formatMoment(p.createdAt)}. Bank payments can take a few days;
              until then there is nothing more to pay for it.
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
