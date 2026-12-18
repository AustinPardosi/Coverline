import { Ban, CalendarClock, CalendarDays, ChevronRight, CircleCheck, CircleMinus, CreditCard, Download, FileBadge, FileText, GitCommitVertical, MessageSquare, Plus, Repeat, RotateCcw, Scale, ScrollText, Sparkles } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ActionButton } from "@/components/ActionButton";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { CancelPendingPaymentButton } from "@/components/CancelPendingPaymentButton";
import { DisputeResponse } from "@/components/DisputeResponse";
import { CertificateForm } from "@/components/CertificateForm";
import { CertificateList } from "@/components/CertificateList";
import { CoverageTerm } from "@/components/CoverageTerm";
import { CloseChangeRequest } from "@/components/CloseChangeRequest";
import { EmailToAction } from "@/components/EmailToAction";
import { Button } from "@/components/ui/button";
import { Money, balanceTone } from "@/components/Money";
import { MoneyDialog } from "@/components/MoneyDialog";
import { PolicyTimeline } from "@/components/PolicyTimeline";
import { EmptyState, Section } from "@/components/Section";
import { StatementTable } from "@/components/StatementTable";
import { StatusBadge } from "@/components/StatusBadge";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GL_LIMITS, type GlLimit, rate, RATING, SHORT_RATE } from "@/domain/rating";
import { DEMO_PASSWORD } from "@/lib/demo";
import { DISPUTE_LABEL, DOCUMENT_KIND, formatDate, formatMoment, formatMoney, formatRevenue, stripeDashboardUrl, TRANSACTION_LABEL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { checkEmails, resendEmail } from "@/server/actions/emailActions";
import { addCoverage, cancelPolicy, changeLimit, correctEffectiveDate, previewAddCoverage, previewCancellation, previewCorrection, previewLimitChange, previewReinstatement, previewRemoveCoverage, previewRenewal, reinstatePolicy, removeCoverage, renewPolicy } from "@/server/actions/policyActions";
import { refundCredit, retryRefund } from "@/server/actions/refundActions";
import { requireRole } from "@/server/auth/guards";
import { getAi } from "@/server/integrations/openrouter";
import { getOpenSuggestion, type Suggestion } from "@/server/services/aiService";
import { listPolicyChangeRequests } from "@/server/services/changeRequestService";
import { listCertificates } from "@/server/services/certificateService";
import { AWAITING_RESPONSE } from "@/server/services/paymentService";
import { getPolicyWorkspace } from "@/server/services/policyService";
import { statementAsRecorded } from "@/server/services/statementService";
import { traceStatement } from "@/server/services/traceService";
import { Select } from "@/components/ui/select";

function StripeLink({ id }: { id: string | null }) {
  if (!id) return <span className="text-ink-muted">—</span>;
  return (
    <a href={stripeDashboardUrl(id)} target="_blank" rel="noreferrer" className="font-mono text-xs text-brand underline-offset-4 hover:underline">
      {id}
    </a>
  );
}

/** Inside a dialog an AI suggestion opened: what it relied on, and its id so confirming links the transaction. */
function FromAi({ suggestion }: { suggestion: Suggestion }) {
  return (
    <>
      <input type="hidden" name="aiSuggestionId" value={suggestion.id} />
      <p className="rounded-md border border-brand/20 bg-brand-tint px-3 py-2 text-sm">
        AI filled this in from the note: “{suggestion.evidenceQuote}” ({suggestion.confidence} confidence). Check the fields, then Preview.
      </p>
    </>
  );
}

/** A dialog field: label, control, optional hint. */
const radioCard =
  "flex cursor-pointer items-start gap-3 rounded-md border border-line-strong/50 p-3 text-sm transition-colors hover:border-brand has-checked:border-brand/40 has-checked:bg-brand-tint/60";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-label text-ink-muted">{label}</span>
      {children}
      {hint && <span className="block text-xs text-ink-muted">{hint}</span>}
    </label>
  );
}

export default async function PolicyWorkspacePage({ params, searchParams }: PageProps<"/broker/policies/[id]">) {
  await requireRole("broker");
  const [{ id }, { issued, suggestion: suggestionId, asRecorded, request: requestId }] = await Promise.all([params, searchParams]);
  const ws = await getPolicyWorkspace(id);
  if (!ws) notFound();
  const [certificates, requests] = await Promise.all([listCertificates(ws.policy.id), listPolicyChangeRequests(ws.policy.id)]);
  const openRequests = requests.filter((r) => r.status === "open");
  const then = typeof asRecorded === "string" ? statementAsRecorded(ws, asRecorded) : null; // the statement as it stood after an earlier transaction
  const { policy, customer } = ws;
  const cancelled = policy.status === "cancelled";
  const dayBefore = (date: string) => new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10);
  const lastDay = dayBefore(policy.termEnd); // the term end itself is not covered
  const liveCyber = ws.coverages.find((c) => c.code === "CYBER" && !c.supersededBy);
  const liveGl = ws.coverages.filter((c) => c.code === "GL" && !c.supersededBy);
  const aiOn = !cancelled && getAi() !== null; // no OpenRouter key: no Email to action
  const suggestion = aiOn && typeof suggestionId === "string" ? await getOpenSuggestion(suggestionId, policy.id) : null;
  const suggested = (action: Suggestion["action"]) => (suggestion?.action === action ? suggestion : null);
  const [add, correct, limits, remove, cancel] = (["add_coverage", "correct_effective_date", "change_limit", "remove_coverage", "cancel_policy"] as const).map(suggested);
  const fromRequest = aiOn ? (openRequests.find((r) => r.id === requestId) ?? null) : null; // ?request= fills Email to action with the customer's words
  const balance = balanceTone(ws.balanceCents);

  return (
    <div className="space-y-8">
      {issued && (
        <div role="status" className="flex gap-3 rounded-md border border-brand/25 bg-brand-tint px-4 py-3 text-sm">
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={1.75} />
          <div>
            <p className="font-medium">Policy issued.</p>
            <p className="text-ink-muted">
              The policyholder can sign in as <span className="font-mono text-ink">{customer.email}</span> with password{" "}
              <span className="font-mono text-ink">{DEMO_PASSWORD}</span>.
            </p>
          </div>
        </div>
      )}

      <div className="space-y-3">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm text-ink-muted">
          <Link href="/broker" className="hover:text-ink">
            Policies
          </Link>
          <ChevronRight className="size-3.5" />
          <span className="font-mono text-xs text-ink">{policy.policyNumber}</span>
        </nav>

        <section className="overflow-hidden rounded-md border border-line bg-surface">
          <div className="flex flex-wrap items-start justify-between gap-6 p-4 sm:gap-8 sm:p-6">
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-display">{customer.legalName}</h1>
                <StatusBadge status={policy.status} label={policy.cancelEffectiveDate ? `Cancelled · effective ${formatDate(policy.cancelEffectiveDate)}` : undefined} />
              </div>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
                <span className="font-mono text-ink">{policy.policyNumber}</span>
                <span aria-hidden>·</span>
                <span className="font-mono text-xs">{customer.displayId}</span>
                {customer.stripeCustomerId && (
                  <>
                    <span aria-hidden>·</span>
                    <StripeLink id={customer.stripeCustomerId} />
                  </>
                )}
              </p>
              <p className="flex items-center gap-2 text-sm text-ink-muted">
                <CalendarDays className="size-4" strokeWidth={1.75} />
                Term {formatDate(policy.termStart)} to {formatDate(policy.termEnd)} · {policy.termDays} days · revenue {formatRevenue(policy.annualRevenueCents)}
                {ws.policy.renewalOf && (
                  <>
                    {" · "}renewal of{" "}
                    <Link href={`/broker/policies/${ws.policy.renewalOf.id}`} className="font-mono text-xs text-brand hover:underline">
                      {ws.policy.renewalOf.policyNumber}
                    </Link>
                  </>
                )}
                {ws.policy.renewedAs && (
                  <>
                    {" · "}renewed as{" "}
                    <Link href={`/broker/policies/${ws.policy.renewedAs.id}`} className="font-mono text-xs text-brand hover:underline">
                      {ws.policy.renewedAs.policyNumber}
                    </Link>
                  </>
                )}
              </p>
            </div>
            <dl className="grid w-full grid-cols-2 gap-4 sm:flex sm:w-auto sm:gap-10">
              <div className="space-y-1">
                <dt className={cn("text-label", balance.className)}>{balance.label}</dt>
                <dd>
                  <Money cents={Math.abs(ws.balanceCents)} className={cn("text-2xl sm:text-amount", balance.className)} />
                </dd>
              </div>
              <div className="space-y-1">
                <dt className="text-label text-ink-muted">{cancelled ? "Earned premium" : "Policy premium"}</dt>
                <dd>
                  <Money cents={ws.premiumCents} className="text-2xl sm:text-amount" />
                </dd>
              </div>
            </dl>
          </div>

          {/* On a phone every button grows, so each wrapped row fills the width; the right-hand group joins the flow (contents). */}
          <div className="flex flex-wrap items-center gap-2 border-t border-line bg-paper/50 px-4 py-3 max-sm:*:grow max-sm:[&>div>*]:grow max-sm:[&>form>button]:w-full max-sm:[&>span>button]:w-full sm:px-6">
            {!cancelled && !liveCyber && (
              <MoneyDialog
                key={add?.id ?? "add"}
                defaultOpen={Boolean(add)}
                trigger={
                  <>
                    <Plus />
                    Add coverage
                  </>
                }
                title="Add coverage"
                confirmLabel="Confirm and post"
                preview={previewAddCoverage.bind(null, policy.id)}
                confirm={addCoverage.bind(null, policy.id)}
              >
                {add && <FromAi suggestion={add} />}
                <Field label="Coverage">
                  <Select name="code" className="w-full">
                    <option value="CYBER">
                      {RATING.CYBER.name}, {RATING.CYBER.limitLabel}, {formatMoney(rate("CYBER", policy.annualRevenueCents).annualCents)} a year
                    </option>
                  </Select>
                </Field>
                <Field label="Effective date" hint={`Inside the term, ${formatDate(policy.termStart)} to ${formatDate(policy.termEnd)}. It runs to the term end.`}>
                  <Input type="date" name="effectiveDate" min={policy.termStart} max={lastDay} defaultValue={add?.effectiveDate} required />
                </Field>
                <Field label="Reason">
                  <Input name="reason" required placeholder="e.g. Customer asked for Cyber" defaultValue={add?.reason} />
                </Field>
              </MoneyDialog>
            )}
            {!cancelled && liveCyber && (
              <MoneyDialog
                key={correct?.id ?? "correct"}
                defaultOpen={Boolean(correct)}
                trigger={
                  <>
                    <CalendarClock />
                    Correct effective date
                  </>
                }
                title="Correct Cyber's effective date"
                confirmLabel="Confirm and post"
                preview={previewCorrection.bind(null, policy.id)}
                confirm={correctEffectiveDate.bind(null, policy.id)}
              >
                <input type="hidden" name="coverageId" value={liveCyber.id} />
                {correct && <FromAi suggestion={correct} />}
                <p className="text-sm">
                  {liveCyber.name} now starts on <strong className="font-semibold">{formatDate(liveCyber.effectiveDate)}</strong>. Its charge is reversed and
                  re-rated from the new date to {formatDate(liveCyber.endDate)}. General Liability always starts on the term start.
                </p>
                <Field label="New effective date">
                  <Input type="date" name="newEffectiveDate" min={policy.termStart} max={dayBefore(liveCyber.endDate)} defaultValue={correct?.effectiveDate} required />
                </Field>
                <Field label="Reason">
                  <Input name="reason" required placeholder="e.g. Customer gave the wrong start date" defaultValue={correct?.reason} />
                </Field>
              </MoneyDialog>
            )}
            {!cancelled && liveCyber && (
              <MoneyDialog
                key={remove?.id ?? "remove"}
                defaultOpen={Boolean(remove)}
                trigger={
                  <>
                    <CircleMinus />
                    Remove Cyber
                  </>
                }
                title="Remove Cyber Liability"
                confirmLabel="Confirm and post"
                preview={previewRemoveCoverage.bind(null, policy.id)}
                confirm={removeCoverage.bind(null, policy.id)}
              >
                {remove && <FromAi suggestion={remove} />}
                <input type="hidden" name="code" value="CYBER" />
                <p className="text-sm">
                  {liveCyber.name} runs from <strong className="font-semibold">{formatDate(liveCyber.effectiveDate)}</strong> to{" "}
                  {formatDate(liveCyber.endDate)}. It ends on the date you pick: its charge is reversed and re-billed for the days it was in force, or taken
                  back in full on or before its start. A credit waits for Refund credit. To remove General Liability, cancel the policy.
                </p>
                <Field label="Ends on" hint={`Inside the term, before ${formatDate(liveCyber.endDate)}.`}>
                  <Input type="date" name="effectiveDate" min={policy.termStart} max={dayBefore(liveCyber.endDate)} defaultValue={remove?.effectiveDate} required />
                </Field>
                <Field label="Reason">
                  <Input name="reason" required placeholder="e.g. Customer no longer stores customer data" defaultValue={remove?.reason} />
                </Field>
              </MoneyDialog>
            )}
            {!cancelled && (
              <MoneyDialog
                key={limits?.id ?? "limits"}
                defaultOpen={Boolean(limits)}
                trigger={
                  <>
                    <Scale />
                    Change limits
                  </>
                }
                title="Change General Liability's limits"
                confirmLabel="Confirm and post"
                preview={previewLimitChange.bind(null, policy.id)}
                confirm={changeLimit.bind(null, policy.id)}
              >
                {limits && <FromAi suggestion={limits} />}
                <div className="space-y-1 text-sm">
                  {liveGl.map((c) => (
                    <p key={c.id}>
                      <strong className="font-semibold">{c.limitLabel}</strong> from {formatDate(c.effectiveDate)} to {formatDate(c.endDate)}
                    </p>
                  ))}
                  <p className="text-ink-muted">
                    The new limits run from the date you pick to the end of the stretch it falls in. That stretch&apos;s charge is reversed and re-billed at the
                    old limits up to the date and the new ones from it.
                  </p>
                </div>
                <Field label="New limits">
                  <Select name="limit" defaultValue={limits?.limit ?? (liveGl.at(-1)?.limitLabel === GL_LIMITS["2M/4M"].limitLabel ? "1M/2M" : "2M/4M")} className="w-full">
                    {Object.entries(GL_LIMITS).map(([key, o]) => (
                      <option key={key} value={key}>
                        {o.limitLabel}, {formatMoney(rate("GL", policy.annualRevenueCents, key as GlLimit).annualCents)} a year
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Effective date" hint={`Inside the term, ${formatDate(policy.termStart)} to ${formatDate(policy.termEnd)}.`}>
                  <Input type="date" name="effectiveDate" min={policy.termStart} max={lastDay} defaultValue={limits?.effectiveDate} required />
                </Field>
                <Field label="Reason">
                  <Input name="reason" required placeholder="e.g. Customer's new contract requires $2M per occurrence" defaultValue={limits?.reason} />
                </Field>
              </MoneyDialog>
            )}
            {!cancelled && !ws.policy.renewedAs && (
              <MoneyDialog
                key="renew"
                trigger={
                  <>
                    <Repeat />
                    Renew
                  </>
                }
                title="Renew into the next term"
                confirmLabel="Confirm and issue"
                preview={previewRenewal.bind(null, policy.id)}
                confirm={renewPolicy.bind(null, policy.id)}
              >
                <p className="text-sm">
                  A new policy from <strong className="font-semibold">{formatDate(policy.termEnd)}</strong> for the next 12 months, with the coverages in force
                  on this one&apos;s last day at today&apos;s rates. Its balance starts at zero and its declarations are emailed; this policy and its balance do not change.
                </p>
                <Field label="Reason">
                  <Input name="reason" required placeholder="e.g. Annual renewal, no changes" />
                </Field>
              </MoneyDialog>
            )}
            {/* The policyholder's own policy page: statement, Pay buttons, documents. Signed out, they sign in and land on it. */}
            <CopyLinkButton path={`/account/policies/${policy.id}`} label="Copy payment link" />
            {ws.refundableCreditCents > 0 && (
              <ActionButton
                action={refundCredit.bind(null, policy.id, ws.refundableCreditCents)}
                label={`Refund credit ${formatMoney(ws.refundableCreditCents)}`}
                pendingLabel="Refunding…"
              />
            )}
            {cancelled && policy.cancelEffectiveDate && (
              <MoneyDialog
                key="reinstate"
                trigger={
                  <>
                    <RotateCcw />
                    Reinstate
                  </>
                }
                title="Reinstate the policy"
                confirmLabel="Confirm and post"
                preview={previewReinstatement.bind(null, policy.id)}
                confirm={reinstatePolicy.bind(null, policy.id)}
              >
                <p className="text-sm">
                  Undoes the cancellation effective <strong className="font-semibold">{formatDate(policy.cancelEffectiveDate)}</strong>: the coverages it ended come
                  back for their original dates, as if the policy was never cancelled. The premium it returned is charged again, so a refund already sent is due
                  again. Not while a refund is still pending.
                </p>
                <Field label="Reason">
                  <Input name="reason" required placeholder="e.g. Customer reopened the business" />
                </Field>
              </MoneyDialog>
            )}
            <div className="ml-auto flex flex-wrap gap-2 max-sm:contents">
              {/* Keyed by the suggestion too: the redirect to ?suggestion= remounts it, closed, behind the pre-filled dialog. */}
              {aiOn && <EmailToAction key={suggestion?.id ?? fromRequest?.id ?? "note"} policyId={policy.id} request={fromRequest} />}
              {!cancelled && (
                <MoneyDialog
                  key={cancel?.id ?? "cancel"}
                  defaultOpen={Boolean(cancel)}
                  danger
                  trigger={
                    <>
                      <Ban />
                      Cancel policy
                    </>
                  }
                  title="Cancel the policy"
                  confirmLabel="Confirm cancellation"
                  preview={previewCancellation.bind(null, policy.id)}
                  confirm={cancelPolicy.bind(null, policy.id)}
                >
                  {cancel && <FromAi suggestion={cancel} />}
                  <p className="text-sm">
                    Each coverage returns its unused days. The policy is cancelled as soon as you confirm, and any credit left is refunded through Stripe.
                  </p>
                  <fieldset className="space-y-1.5">
                    <legend className="text-label text-ink-muted">Who asked to cancel?</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className={radioCard}>
                        <input type="radio" name="basis" value="pro_rata" defaultChecked className="mt-0.5 size-4" />
                        <span>
                          <span className="block font-medium">The insurer or broker</span>
                          <span className="block text-ink-muted">Pro-rata: every unused day comes back.</span>
                        </span>
                      </label>
                      <label className={radioCard}>
                        <input type="radio" name="basis" value="short_rate" className="mt-0.5 size-4" />
                        <span>
                          <span className="block font-medium">The insured</span>
                          <span className="block text-ink-muted">
                            Short-rate: {SHORT_RATE.returnPercent}% of that comes back, and at least {SHORT_RATE.minimumEarnedPercent}% of each charge is kept.
                          </span>
                        </span>
                      </label>
                    </div>
                  </fieldset>
                  <Field label="Cancel date" hint={`Inside the term. ${formatDate(policy.termStart)} returns everything.`}>
                    <Input type="date" name="cancelDate" min={policy.termStart} max={lastDay} defaultValue={cancel?.effectiveDate} required />
                  </Field>
                  <Field label="Reason">
                    <Input name="reason" required placeholder="e.g. Customer closed the business" defaultValue={cancel?.reason} />
                  </Field>
                </MoneyDialog>
              )}
            </div>
          </div>
        </section>
      </div>

      {openRequests.length > 0 && (
        <Section title="Change requests from the customer" aside={<span className="text-sm text-ink-muted">{openRequests.length} open</span>}>
          <ul className="divide-y divide-line rounded-md border border-line bg-surface">
            {openRequests.map((r) => (
              <li key={r.id} className="space-y-2 px-4 py-3">
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                  <MessageSquare className="size-3.5" strokeWidth={1.75} />
                  <span className="font-mono">{r.displayId}</span> · {r.requestedBy} · {formatMoment(r.createdAt)}
                </p>
                <p className="text-sm">“{r.message}”</p>
                <div className="flex flex-wrap items-center gap-3">
                  {aiOn && (
                    <Button asChild variant="secondary" size="sm">
                      <Link href={`/broker/policies/${policy.id}?request=${r.id}`}>
                        <Sparkles />
                        Use in Email to action
                      </Link>
                    </Button>
                  )}
                  <CloseChangeRequest policyId={policy.id} requestId={r.id} />
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Coverages">
        <CoverageTerm termStart={policy.termStart} termEnd={policy.termEnd} coverages={ws.coverages.filter((c) => !c.supersededBy)} cancelled={cancelled} />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Coverage</TableHead>
              <TableHead>Limit</TableHead>
              <TableHead className="text-right">Annual premium</TableHead>
              <TableHead>Effective</TableHead>
              <TableHead>Ends</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ws.coverages.map((c) => (
              <TableRow key={c.id} className={c.supersededBy ? "text-ink-muted" : undefined}>
                <TableCell className={cn(!c.supersededBy && "font-medium")}>
                  {c.name} <span className="font-mono text-xs font-normal text-ink-muted">{c.code}</span>
                </TableCell>
                <TableCell>{c.limitLabel}</TableCell>
                <TableCell className="text-right">
                  <Money cents={c.annualPremiumCents} />
                </TableCell>
                <TableCell>{formatDate(c.effectiveDate)}</TableCell>
                <TableCell>{formatDate(c.endDate)}</TableCell>
                <TableCell>
                  {c.supersededBy ? (
                    <StatusBadge status="replaced" label={`Replaced by ${c.supersededBy}`} />
                  ) : cancelled ? (
                    <StatusBadge status="cancelled" />
                  ) : (
                    <StatusBadge status="live" />
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>

      <Section
        title={`Payments${ws.refunds.length > 0 ? " and refunds" : ""}`}
        aside={
          <p className="text-sm text-ink-muted">
            Payable now <Money cents={ws.payableNowCents} className="ml-1 text-ink" />
          </p>
        }
      >
        {ws.payments.length === 0 ? (
          <EmptyState icon={<CreditCard />}>No payments yet.</EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Payment</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Stripe</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Started</TableHead>
                <TableHead>Stripe said</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ws.payments.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-mono text-xs">{p.displayId}</TableCell>
                  <TableCell>{p.method === "us_bank_account" ? "Bank" : "Card"}</TableCell>
                  <TableCell>
                    <span className="flex flex-wrap gap-1">
                      <StatusBadge status={p.status} />
                      {p.disputeStatus && <StatusBadge status={p.disputeStatus} label={DISPUTE_LABEL[p.disputeStatus] ?? `Dispute: ${p.disputeStatus}`} />}
                    </span>
                  </TableCell>
                  <TableCell>
                    <StripeLink id={p.stripePaymentIntentId} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money cents={p.amountCents} />
                  </TableCell>
                  <TableCell className="text-ink-muted">{formatMoment(p.createdAt)}</TableCell>
                  <TableCell className="max-w-xs min-w-48 whitespace-normal text-ink-muted">
                    {/* a pending bank debit: Stripe has said nothing yet, so its cancel (and a refusal) sits here */}
                    {p.status === "pending" && p.method === "us_bank_account" ? (
                      <CancelPendingPaymentButton paymentId={p.id} />
                    ) : AWAITING_RESPONSE.has(p.disputeStatus ?? "") ? (
                      <DisputeResponse paymentId={p.id} policyNumber={policy.policyNumber} />
                    ) : p.disputeStatus ? (
                      `Disputed as ${p.disputeReason}`
                    ) : (
                      (p.failureMessage ?? "")
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {ws.refunds.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Refund</TableHead>
                <TableHead>From</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Stripe</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Requested</TableHead>
                <TableHead>Stripe said</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {ws.refunds.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono text-xs">{r.displayId}</TableCell>
                  <TableCell className="font-mono text-xs">{r.paymentDisplayId}</TableCell>
                  <TableCell>
                    <StatusBadge status={r.status} />
                  </TableCell>
                  <TableCell>
                    <StripeLink id={r.stripeRefundId} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Money cents={r.amountCents} />
                  </TableCell>
                  <TableCell className="text-ink-muted">{formatMoment(r.createdAt)}</TableCell>
                  <TableCell className="max-w-xs min-w-48 whitespace-normal text-ink-muted">
                    {r.canRetry && r.failureReason
                      ? `No answer: ${r.failureReason}`
                      : r.status === "failed"
                        ? `${(r.failureReason ?? "unknown").replace(/_/g, " ")}. The credit is back; refund it again.`
                        : ""}
                  </TableCell>
                  <TableCell>{r.canRetry && <ActionButton action={retryRefund.bind(null, r.id)} label="Retry refund" pendingLabel="Retrying…" size="sm" />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <Tabs defaultValue={then ? "statement" : "timeline"} id="history">
        <TabsList>
          <TabsTrigger value="timeline">
            <GitCommitVertical />
            Timeline
          </TabsTrigger>
          <TabsTrigger value="statement">
            <ScrollText />
            Statement
          </TabsTrigger>
          <TabsTrigger value="documents">
            <FileText />
            Documents
          </TabsTrigger>
          <TabsTrigger value="certificates">
            <FileBadge />
            Certificates
          </TabsTrigger>
        </TabsList>
        <TabsContent value="timeline">
          <PolicyTimeline timeline={ws.timeline} />
        </TabsContent>
        <TabsContent value="statement" className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {ws.timeline.length > 1 && (
              <nav aria-label="Show the statement as recorded" className="flex flex-wrap items-center gap-1.5 text-sm">
                <span className="text-ink-muted">As recorded:</span>
                {[{ label: "Now", href: "", current: !then, title: "Every line recorded so far" }]
                  .concat(
                    ws.timeline.map((t) => ({
                      label: t.displayId.split("-").at(-1)!,
                      href: `asRecorded=${t.displayId}`,
                      current: then?.transaction.id === t.id,
                      title: `Right after ${t.displayId} (${TRANSACTION_LABEL[t.type]}) was recorded, ${formatMoment(t.recordedAt)}`,
                    })),
                  )
                  .map((o) => (
                    <a
                      key={o.label}
                      href={`?${o.href}#history`}
                      title={o.title}
                      aria-current={o.current ? "true" : undefined}
                      className={cn(
                        "rounded-sm border px-2 py-0.5 font-mono text-xs",
                        o.current ? "border-brand bg-brand text-white" : "border-line-strong text-ink hover:border-brand hover:text-brand",
                      )}
                    >
                      {o.label}
                    </a>
                  ))}
              </nav>
            )}
            {ws.statement.length > 0 && (
              <a href={`/api/policies/${ws.policy.id}/statement`} target="_blank" rel="noreferrer" className="ml-auto flex w-fit items-center gap-1.5 text-sm font-medium text-brand hover:underline">
                <Download className="size-4" strokeWidth={1.75} />
                Statement PDF (policyholder&apos;s view)
              </a>
            )}
          </div>
          {then && (
            <p className="rounded-md border border-brand/30 bg-brand-tint px-3 py-2 text-sm">
              As recorded right after <span className="font-mono text-xs">{then.transaction.displayId}</span> ({TRANSACTION_LABEL[then.transaction.type]}), {formatMoment(then.transaction.recordedAt)}.{" "}
              {then.laterLines > 0
                ? `${then.laterLines} later line${then.laterLines === 1 ? " is" : "s are"} hidden, so a charge reversed since then shows as live.`
                : "Nothing has been recorded since."}
            </p>
          )}
          <StatementTable rows={then?.statement ?? ws.statement} traces={traceStatement(then ? { ...ws, statement: then.statement } : ws, "broker")} />
        </TabsContent>
        <TabsContent value="documents" className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-ink-muted">Each document is rendered once and emailed to the Mailtrap sandbox; Check emails reads the sandbox back.</p>
            <ActionButton action={checkEmails.bind(null, policy.id)} label="Check emails" pendingLabel="Checking…" size="sm" />
          </div>
          {ws.documents.length === 0 ? (
            <EmptyState icon={<FileText />}>No documents yet.</EmptyState>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Document</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>Transaction</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Emailed to</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Mailtrap message</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {ws.documents.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell>
                      <a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-brand hover:underline">
                        <FileText className="size-3.5" strokeWidth={1.75} />
                        {d.displayId}
                      </a>
                    </TableCell>
                    <TableCell>{DOCUMENT_KIND[d.kind]}</TableCell>
                    <TableCell className="font-mono text-xs">{d.transactionDisplayId}</TableCell>
                    <TableCell className="text-ink-muted">{formatMoment(d.createdAt)}</TableCell>
                    <TableCell>{d.email?.toEmail ?? "Not emailed"}</TableCell>
                    <TableCell>{d.email && <StatusBadge status={d.email.status} />}</TableCell>
                    <TableCell className="max-w-xs min-w-48 whitespace-normal text-ink-muted">
                      {d.email?.status === "failed" ? d.email.error : <span className="font-mono text-xs">{d.email?.mailtrapMessageId}</span>}
                    </TableCell>
                    <TableCell>{d.email?.status === "failed" && <ActionButton action={resendEmail.bind(null, d.email.id)} label="Resend" pendingLabel="Sending…" size="sm" />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TabsContent>
        <TabsContent value="certificates" className="space-y-3">
          <p className="text-sm text-ink-muted">
            Proof of coverage for a third party, made by you or the policyholder. It moves no money. Its link shows the holder whether the policy still matches.
          </p>
          {ws.policy.status === "active" && <CertificateForm policyId={ws.policy.id} />}
          <CertificateList certificates={certificates} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
