import { notFound } from "next/navigation";
import { Money } from "@/components/Money";
import { PayByBankForm } from "@/components/PayByBankForm";
import { PayByCardButton } from "@/components/PayByCardButton";
import { StatusBadge } from "@/components/StatusBadge";
import { TraceDrawer } from "@/components/TraceDrawer";
import { formatDate, formatMoment, formatMoney } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { getPolicyWorkspace } from "@/server/services/policyService";
import { traceStatement } from "@/server/services/traceService";

export default async function Page({ params }: PageProps<"/account/policies/[id]">) {
  const session = await requireRole("policyholder");
  const { id } = await params;
  const ws = await getPolicyWorkspace(id);
  if (!ws || ws.customer.id !== session.customerId) notFound();
  const { policy, balanceCents, payableNowCents, payments } = ws;
  const pending = payments.filter((p) => p.status === "pending");
  const lines = traceStatement(ws, "policyholder");
  const how = (p: (typeof payments)[number]) => (p.method === "us_bank_account" ? "by bank" : "by card");

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <div className="flex items-center gap-3">
          <h1 className="font-mono text-xl font-semibold">{policy.policyNumber}</h1>
          <StatusBadge status={policy.status} label={policy.cancelEffectiveDate ? `Cancelled · effective ${formatDate(policy.cancelEffectiveDate)}` : undefined} />
        </div>
        <p className="text-sm text-muted-foreground">
          Covers {formatDate(policy.termStart)} to {formatDate(policy.termEnd)}
        </p>
      </header>

      <section className="space-y-3 rounded-lg border p-5">
        <p className="text-sm text-muted-foreground">{balanceCents < 0 ? "Credit" : "Amount due"}</p>
        <Money cents={Math.abs(balanceCents)} className="text-3xl font-semibold" />
        {payableNowCents > 0 && (
          <div className="space-y-3">
            {pending.length > 0 && <p className="text-sm">You can pay {formatMoney(payableNowCents)} now.</p>}
            <PayByCardButton policyId={policy.id} />
            <PayByBankForm policyId={policy.id} />
          </div>
        )}
      </section>

      {pending.length > 0 && (
        <section aria-label="Payments in progress" className="space-y-1 rounded-lg border border-dashed p-4 text-sm">
          <p className="font-medium">Payment in progress</p>
          {pending.map((p) => (
            <p key={p.id}>
              {formatMoney(p.amountCents)} {how(p)}, started {formatMoment(p.createdAt)} ({p.displayId}). Bank payments can take a few days;
              until then there is nothing more to pay for it.
            </p>
          ))}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-medium">Statement</h2>
        {lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing on your statement yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border text-sm">
            {lines.map((t, i) => (
              <li key={t.lineId} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
                <span className="w-28 text-muted-foreground">{formatDate(ws.statement[i].effectiveDate)}</span>
                <span>{t.title}</span>
                <Money cents={t.amountCents} signed className="ml-auto" />
                <TraceDrawer trace={t} className="text-muted-foreground underline underline-offset-4">
                  Why this amount?
                </TraceDrawer>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Payments</h2>
        {payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No payments yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border text-sm">
            {payments.map((p) => (
              <li key={p.id} className="flex items-center gap-3 p-3">
                <span className="font-mono">{p.displayId}</span>
                <span className="text-muted-foreground">{how(p)}</span>
                <StatusBadge status={p.status} label={p.status === "open" ? "Not paid" : undefined} />
                {p.failureMessage && <span className="text-muted-foreground">{p.failureMessage}</span>}
                <Money cents={p.amountCents} className="ml-auto" />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
