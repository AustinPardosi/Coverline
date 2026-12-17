import { notFound } from "next/navigation";
import { Money } from "@/components/Money";
import { PayByCardButton } from "@/components/PayByCardButton";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDate, formatMoney } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { getPolicyWorkspace } from "@/server/services/policyService";

export default async function Page({ params }: PageProps<"/account/policies/[id]">) {
  const session = await requireRole("policyholder");
  const { id } = await params;
  const ws = await getPolicyWorkspace(id);
  if (!ws || ws.customer.id !== session.customerId) notFound();
  const { policy, balanceCents, payableNowCents, payments } = ws;
  const pendingCents = payments.filter((p) => p.status === "pending").reduce((total, p) => total + p.amountCents, 0);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <div className="flex items-center gap-3">
          <h1 className="font-mono text-xl font-semibold">{policy.policyNumber}</h1>
          <StatusBadge status={policy.status} />
        </div>
        <p className="text-sm text-muted-foreground">
          Covers {formatDate(policy.termStart)} to {formatDate(policy.termEnd)}
        </p>
      </header>

      <section className="space-y-3 rounded-lg border p-5">
        <p className="text-sm text-muted-foreground">{balanceCents < 0 ? "Credit" : "Amount due"}</p>
        <Money cents={Math.abs(balanceCents)} className="text-3xl font-semibold" />
        {pendingCents > 0 && (
          <p className="text-sm">
            A payment of {formatMoney(pendingCents)} is still processing. You can pay {formatMoney(payableNowCents)} now.
          </p>
        )}
        {payableNowCents > 0 && <PayByCardButton policyId={policy.id} />}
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
