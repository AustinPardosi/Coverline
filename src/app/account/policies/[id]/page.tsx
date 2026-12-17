import { notFound } from "next/navigation";
import { AmountDue } from "@/components/AmountDue";
import { ExplainBill } from "@/components/ExplainBill";
import { Money } from "@/components/Money";
import { StatusBadge } from "@/components/StatusBadge";
import { TraceDrawer } from "@/components/TraceDrawer";
import { DOCUMENT_KIND, formatDate, formatMoment } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { getAi } from "@/server/integrations/openrouter";
import { coverageInWords } from "@/server/services/accountService";
import { getPolicyWorkspace } from "@/server/services/policyService";
import { traceStatement } from "@/server/services/traceService";

// Payment statuses as the policyholder reads them.
const PAYMENT_STATUS = { open: "Not finished", pending: "Processing", succeeded: "Paid", failed: "Failed", canceled: "Canceled" } as const;

export default async function Page({ params }: PageProps<"/account/policies/[id]">) {
  const session = await requireRole("policyholder");
  const { id } = await params;
  const ws = await getPolicyWorkspace(id);
  if (!ws || ws.customer.id !== session.customerId) notFound();
  const { policy, payments, documents } = ws;
  const lines = traceStatement(ws, "policyholder");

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

      <section className="rounded-lg border p-5">
        <AmountDue policyId={policy.id} balanceCents={ws.balanceCents} payableNowCents={ws.payableNowCents} pendingPayments={payments.filter((p) => p.status === "pending")} />
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Coverage</h2>
        <ul className="space-y-1 rounded-lg border p-3 text-sm">
          {coverageInWords(ws.coverages).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Statement</h2>
        {lines.length > 0 && getAi() !== null && <ExplainBill policyId={policy.id} />}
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
              <li key={p.id} className="flex flex-wrap items-center gap-3 p-3">
                <span className="text-muted-foreground">{formatMoment(p.createdAt)}</span>
                <span>{p.method === "us_bank_account" ? "Bank payment" : "Card payment"}</span>
                <StatusBadge status={p.status} label={PAYMENT_STATUS[p.status]} />
                {p.failureMessage && <span className="text-muted-foreground">{p.failureMessage}</span>}
                <Money cents={p.amountCents} className="ml-auto" />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-medium">Documents</h2>
        {documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No documents yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border text-sm">
            {documents.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 p-3">
                <span>{DOCUMENT_KIND[d.kind]}</span>
                <span className="text-muted-foreground">{formatMoment(d.createdAt)}</span>
                <a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer" className="ml-auto underline underline-offset-4">
                  Download PDF
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
