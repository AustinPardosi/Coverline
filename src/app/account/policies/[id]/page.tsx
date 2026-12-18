import { Check, ChevronRight, CreditCard, Download, FileBadge, FileText, GitCommitVertical, Landmark, MessageSquare, ScrollText } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AmountDue } from "@/components/AmountDue";
import { CertificateForm } from "@/components/CertificateForm";
import { CertificateList } from "@/components/CertificateList";
import { CoverageTerm } from "@/components/CoverageTerm";
import { ExplainBill } from "@/components/ExplainBill";
import { RequestChangeForm } from "@/components/RequestChangeForm";
import { balanceTone, Money } from "@/components/Money";
import { EmptyState } from "@/components/Section";
import { StatusBadge } from "@/components/StatusBadge";
import { TraceDrawer } from "@/components/TraceDrawer";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DISPUTE_WORDS, DOCUMENT_KIND, formatDate, formatMoment, WHAT_HAPPENED } from "@/lib/format";
import { cn } from "@/lib/utils";
import { requireRole } from "@/server/auth/guards";
import { getAi } from "@/server/integrations/openrouter";
import { coverageInWords } from "@/server/services/accountService";
import { getPolicyWorkspace } from "@/server/services/policyService";
import { listCertificates } from "@/server/services/certificateService";
import { listPolicyChangeRequests, type PolicyChangeRequest } from "@/server/services/changeRequestService";
import { traceStatement } from "@/server/services/traceService";

// Payment statuses as the policyholder reads them.
const PAYMENT_STATUS = { open: "Not finished", pending: "Processing", succeeded: "Paid", failed: "Failed", canceled: "Canceled" } as const;
// The day something was recorded, in UTC like every date here.
const recordedOn = (at: Date) => formatDate(at.toISOString().slice(0, 10));
const REQUEST_STATUS = { open: "Waiting for your broker", done: "Done", declined: "Declined" } as const;

/** The broker's answer to a change request, in a sentence. */
function answer(r: PolicyChangeRequest) {
  const who = r.resolvedBy ?? "Your broker";
  const when = r.resolvedAt ? ` on ${recordedOn(r.resolvedAt)}` : "";
  const note = r.brokerNote ? `: “${r.brokerNote}”` : ".";
  return r.status === "declined" ? `${who} declined it${when}${note}` : `${who} made the change${when}${note}`;
}

export default async function Page({ params }: PageProps<"/account/policies/[id]">) {
  const session = await requireRole("policyholder");
  const { id } = await params;
  const ws = await getPolicyWorkspace(id);
  if (!ws || ws.customer.id !== session.customerId) notFound();
  const { policy, payments, documents } = ws;
  const [certificates, requests] = await Promise.all([listCertificates(policy.id), listPolicyChangeRequests(policy.id)]);
  const lines = traceStatement(ws, "policyholder");
  const closing = balanceTone(ws.balanceCents);
  const live = ws.coverages.filter((c) => !c.supersededBy);

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm text-ink-muted">
          <Link href="/account" className="hover:text-ink">
            My policies
          </Link>
          <ChevronRight className="size-3.5" />
          <span className="font-mono text-xs text-ink">{policy.policyNumber}</span>
        </nav>
        <header className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-display">Startup Liability</h1>
            <StatusBadge status={policy.status} label={policy.cancelEffectiveDate ? `Cancelled · effective ${formatDate(policy.cancelEffectiveDate)}` : undefined} />
          </div>
          <p className="text-sm text-ink-muted">
            Policy <span className="font-mono text-ink">{policy.policyNumber}</span> · covers {formatDate(policy.termStart)} to {formatDate(policy.termEnd)}
            {policy.renewalOf && (
              <>
                {" · "}renews{" "}
                <Link href={`/account/policies/${policy.renewalOf.id}`} className="font-mono text-brand hover:underline">
                  {policy.renewalOf.policyNumber}
                </Link>
              </>
            )}
            {policy.renewedAs && (
              <>
                {" · "}renewed as{" "}
                <Link href={`/account/policies/${policy.renewedAs.id}`} className="font-mono text-brand hover:underline">
                  {policy.renewedAs.policyNumber}
                </Link>
              </>
            )}
          </p>
        </header>
      </div>

      <div className="space-y-4">
        {/* The same summary as the policy's card on My policies: what is covered beside what is owed. */}
        <section className="grid gap-6 rounded-md border border-line bg-surface p-5 md:grid-cols-[1fr_1.2fr]">
          <div className="space-y-2">
            <h2 className="text-label text-ink-muted">Your coverage</h2>
            <ul className="space-y-2 text-sm">
              {coverageInWords(ws.coverages).map((line) => (
                <li key={line} className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={2} />
                  {line}
                </li>
              ))}
            </ul>
          </div>
          <AmountDue policyId={policy.id} balanceCents={ws.balanceCents} payableNowCents={ws.payableNowCents} pendingPayments={payments.filter((p) => p.status === "pending")} />
        </section>
        {live.length > 0 && <CoverageTerm termStart={policy.termStart} termEnd={policy.termEnd} coverages={live} cancelled={policy.status === "cancelled"} />}
      </div>

      <Tabs defaultValue="statement">
        <TabsList>
          <TabsTrigger value="statement">
            <ScrollText />
            Statement
          </TabsTrigger>
          <TabsTrigger value="history">
            <GitCommitVertical />
            History
          </TabsTrigger>
          <TabsTrigger value="payments">
            <CreditCard />
            Payments
          </TabsTrigger>
          <TabsTrigger value="documents">
            <FileText />
            Documents
          </TabsTrigger>
          <TabsTrigger value="certificates">
            <FileBadge />
            Certificates
          </TabsTrigger>
          <TabsTrigger value="requests">
            <MessageSquare />
            Ask for a change
          </TabsTrigger>
        </TabsList>

        <TabsContent value="history">
          <ol className="space-y-0 rounded-md border border-line bg-surface p-5">
            {ws.timeline.map((t, i) => (
              <li key={t.id} className="relative flex gap-4 pb-5 last:pb-0">
                {i < ws.timeline.length - 1 && <span aria-hidden className="absolute top-4 bottom-0 left-[5px] w-px bg-line" />}
                <span aria-hidden className="relative mt-1.5 size-[11px] shrink-0 rounded-full border-2 border-brand bg-surface" />
                <div className="space-y-0.5 text-sm">
                  <p className="font-medium">{WHAT_HAPPENED[t.type]}</p>
                  <p className="text-ink-muted">
                    Effective <span className="text-ink">{formatDate(t.effectiveDate)}</span> · recorded {recordedOn(t.recordedAt)}
                  </p>
                  {t.reason && <p className="text-ink-muted">{t.reason}</p>}
                </div>
              </li>
            ))}
          </ol>
        </TabsContent>

        <TabsContent value="statement" className="space-y-3">
          {lines.length > 0 && (
            <div className="flex flex-wrap items-start justify-between gap-3">
              {getAi() !== null ? <ExplainBill policyId={policy.id} /> : <span />}
              <a href={`/api/policies/${policy.id}/statement`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline">
                <Download className="size-4" strokeWidth={1.75} />
                Download statement (PDF)
              </a>
            </div>
          )}
          {lines.length === 0 ? (
            <EmptyState icon={<ScrollText />}>Nothing on your statement yet.</EmptyState>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line bg-surface text-sm">
              <li aria-hidden className="hidden gap-x-4 px-4 py-2 text-label text-ink-muted sm:flex">
                <span className="w-32">Date</span>
                <span className="flex-1">What happened</span>
                <span className="w-28 text-right">Amount</span>
                <span className="w-28 text-right">Balance</span>
                <span className="w-32" />
              </li>
              {lines.map((t, i) => {
                const row = ws.statement[i];
                const replaced = row.reversedByDisplayId !== null; // the original charge stays, marked, and is taken back below
                return (
                  // On a phone (a grid, placed by order): what happened and the amount, then the dates and the balance, then the trace link.
                  <li
                    key={t.lineId}
                    className={cn("relative grid cursor-pointer grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 px-4 py-3 hover:bg-paper/60 sm:flex sm:items-center", replaced && "text-ink-muted")}
                  >
                    <span className="order-1 text-xs text-ink-muted sm:order-none sm:w-32 sm:text-sm sm:text-inherit">
                      <span className="whitespace-nowrap sm:block">
                        {formatDate(row.effectiveDate)}
                        <span className="sm:hidden"> ·</span>
                      </span>{" "}
                      <span className="whitespace-nowrap sm:block sm:text-xs sm:text-ink-muted">recorded {recordedOn(row.postedAt)}</span>
                    </span>
                    <span className="min-w-0 sm:flex-1">
                      <span className={cn("block", replaced && "line-through decoration-line-strong")}>{t.title}</span>
                      {replaced && <span className="block text-xs">Replaced by a change below</span>}
                    </span>
                    <Money cents={t.amountCents} signed className={cn("text-right sm:w-28", replaced && "line-through decoration-line-strong")} />
                    <span className="order-1 text-right text-xs text-ink-muted sm:order-none sm:w-28 sm:text-sm sm:text-inherit">
                      <span className="sm:sr-only">Balance </span>
                      <Money cents={row.balanceCents} />
                    </span>
                    <TraceDrawer trace={t} className="order-2 mt-1 text-xs text-brand after:absolute after:inset-0 hover:underline sm:order-none sm:mt-0 sm:w-32 sm:text-right sm:text-sm">
                      Why this amount?
                    </TraceDrawer>
                  </li>
                );
              })}
              <li className={cn("flex items-center justify-end gap-x-4 px-4 py-3 font-medium", closing.className)}>
                <span>{closing.label}</span>
                <Money cents={Math.abs(ws.balanceCents)} className="text-right sm:w-28" />
                <span className="hidden w-32 sm:block" />
              </li>
            </ul>
          )}
        </TabsContent>

        <TabsContent value="payments">
          {payments.length === 0 ? (
            <EmptyState icon={<CreditCard />}>No payments yet.</EmptyState>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line bg-surface text-sm">
              {payments.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-paper text-ink-muted">
                    {p.method === "us_bank_account" ? <Landmark className="size-4" strokeWidth={1.75} /> : <CreditCard className="size-4" strokeWidth={1.75} />}
                  </span>
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{p.method === "us_bank_account" ? "Bank payment" : "Card payment"}</span>
                      <StatusBadge status={p.status} label={PAYMENT_STATUS[p.status]} />
                      {p.disputeStatus && DISPUTE_WORDS[p.disputeStatus] && <StatusBadge status={p.disputeStatus} label={DISPUTE_WORDS[p.disputeStatus]} />}
                    </span>
                    <span className="block text-xs text-ink-muted">{formatMoment(p.createdAt)}</span>
                    {p.failureMessage && <span className="block text-ink-muted">{p.failureMessage}</span>}
                  </span>
                  <Money cents={p.amountCents} className="shrink-0" />
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="documents">
          {documents.length === 0 ? (
            <EmptyState icon={<FileText />}>No documents yet.</EmptyState>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line bg-surface text-sm">
              {documents.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-paper text-ink-muted">
                    <FileText className="size-4" strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{DOCUMENT_KIND[d.kind]}</span>
                    <span className="block text-xs text-ink-muted">{formatMoment(d.createdAt)}</span>
                  </span>
                  <a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1.5 font-medium text-brand hover:underline">
                    <Download className="size-4" strokeWidth={1.75} />
                    Download PDF
                  </a>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="requests" className="space-y-3">
          <p className="text-sm text-ink-muted">
            Adding Cyber, a different start date, other limits, cancelling or anything else: tell your broker here. They make the change, and you see the new
            amounts here before you pay.
          </p>
          <RequestChangeForm policyId={policy.id} />
          {requests.length === 0 ? (
            <EmptyState icon={<MessageSquare />}>No requests yet.</EmptyState>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line bg-surface">
              {requests.map((r) => (
                <li key={r.id} className="space-y-1 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={r.status} label={REQUEST_STATUS[r.status]} />
                    <span className="text-xs text-ink-muted">
                      {r.displayId} · sent {recordedOn(r.createdAt)}
                    </span>
                  </div>
                  <p className="text-sm">“{r.message}”</p>
                  {r.status !== "open" && <p className="text-sm text-ink-muted">{answer(r)}</p>}
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="certificates" className="space-y-3">
          <p className="text-sm text-ink-muted">
            Need proof of insurance for a customer, a landlord or an investor? Make a certificate here. It lists your coverage, and its link lets them check later that the policy
            still matches it.
          </p>
          {policy.status === "active" ? (
            <CertificateForm policyId={policy.id} />
          ) : (
            <p className="text-sm text-ink-muted">This policy is cancelled, so it can&apos;t have a new certificate.</p>
          )}
          <CertificateList certificates={certificates} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
