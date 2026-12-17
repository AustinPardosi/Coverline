import { notFound } from "next/navigation";
import { ActionButton } from "@/components/ActionButton";
import { CancelPendingPaymentButton } from "@/components/CancelPendingPaymentButton";
import { EmailToAction } from "@/components/EmailToAction";
import { Money } from "@/components/Money";
import { MoneyDialog } from "@/components/MoneyDialog";
import { PolicyTimeline } from "@/components/PolicyTimeline";
import { StatementTable } from "@/components/StatementTable";
import { StatusBadge } from "@/components/StatusBadge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RATING_V1 } from "@/domain/rating";
import { DEMO_PASSWORD } from "@/lib/demo";
import { DOCUMENT_KIND, formatDate, formatMoment, formatMoney, stripeDashboardUrl } from "@/lib/format";
import { checkEmails, resendEmail } from "@/server/actions/emailActions";
import { addCoverage, cancelPolicy, correctEffectiveDate, previewAddCoverage, previewCancellation, previewCorrection } from "@/server/actions/policyActions";
import { refundCredit, retryRefund } from "@/server/actions/refundActions";
import { requireRole } from "@/server/auth/guards";
import { getAi } from "@/server/integrations/openrouter";
import { getOpenSuggestion, type Suggestion } from "@/server/services/aiService";
import { getPolicyWorkspace } from "@/server/services/policyService";
import { traceStatement } from "@/server/services/traceService";

/** Inside a dialog an AI suggestion opened: what it relied on, and its id so confirming links the transaction. */
function StripeLink({ id }: { id: string | null }) {
  if (!id) return <span className="text-muted-foreground">—</span>;
  return (
    <a href={stripeDashboardUrl(id)} target="_blank" rel="noreferrer" className="font-mono text-xs underline underline-offset-4">
      {id}
    </a>
  );
}

function FromAi({ suggestion }: { suggestion: Suggestion }) {
  return (
    <>
      <input type="hidden" name="aiSuggestionId" value={suggestion.id} />
      <p className="rounded-md bg-muted px-3 py-2 text-sm">
        AI filled this in from the note: “{suggestion.evidenceQuote}” ({suggestion.confidence} confidence). Check the fields, then Preview.
      </p>
    </>
  );
}

export default async function PolicyWorkspacePage({ params, searchParams }: PageProps<"/broker/policies/[id]">) {
  await requireRole("broker");
  const [{ id }, { issued, suggestion: suggestionId }] = await Promise.all([params, searchParams]);
  const ws = await getPolicyWorkspace(id);
  if (!ws) notFound();
  const { policy, customer } = ws;
  const cancelled = policy.status === "cancelled";
  const lastDay = new Date(Date.parse(policy.termEnd) - 86_400_000).toISOString().slice(0, 10); // the term end itself is not covered
  const liveCyber = ws.coverages.find((c) => c.code === "CYBER" && !c.supersededBy);
  const aiOn = !cancelled && getAi() !== null; // no OpenRouter key: no Email to action
  const suggestion = aiOn && typeof suggestionId === "string" ? await getOpenSuggestion(suggestionId, policy.id) : null;
  const suggested = (action: Suggestion["action"]) => (suggestion?.action === action ? suggestion : null);
  const [add, correct, cancel] = [suggested("add_coverage"), suggested("correct_effective_date"), suggested("cancel_policy")];

  return (
    <div className="space-y-6">
      {issued && (
        <div role="status" className="rounded-lg border bg-muted/40 p-4 text-sm">
          <p className="font-medium">Policy issued.</p>
          <p className="text-muted-foreground">
            The policyholder can sign in as <span className="font-mono text-foreground">{customer.email}</span> with password{" "}
            <span className="font-mono text-foreground">{DEMO_PASSWORD}</span>.
          </p>
        </div>
      )}

      <header className="flex flex-wrap items-start justify-between gap-6">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="font-mono text-xl font-semibold">{policy.policyNumber}</h1>
            <StatusBadge status={policy.status} label={policy.cancelEffectiveDate ? `Cancelled · effective ${formatDate(policy.cancelEffectiveDate)}` : undefined} />
          </div>
          <p>
            {customer.legalName} <span className="text-sm text-muted-foreground">· {customer.displayId}</span>
            {customer.stripeCustomerId && (
              <span className="text-sm text-muted-foreground">
                {" · "}
                <StripeLink id={customer.stripeCustomerId} />
              </span>
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            Term {formatDate(policy.termStart)} to {formatDate(policy.termEnd)} ({policy.termDays} days)
          </p>
        </div>
        <dl className="flex gap-8 text-right">
          <div>
            <dt className="text-sm text-muted-foreground">{ws.balanceCents < 0 ? "Credit" : "Amount due"}</dt>
            <dd className="text-2xl font-semibold">
              <Money cents={Math.abs(ws.balanceCents)} />
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{cancelled ? "Earned premium" : "Policy premium"}</dt>
            <dd className="text-2xl font-semibold">
              <Money cents={ws.premiumCents} />
            </dd>
          </div>
        </dl>
      </header>

      <div className="flex flex-wrap gap-2">
        {!cancelled && !liveCyber && (
          <MoneyDialog
            key={add?.id ?? "add"}
            defaultOpen={Boolean(add)}
            trigger="Add coverage"
            title="Add coverage"
            confirmLabel="Confirm and post"
            preview={previewAddCoverage.bind(null, policy.id)}
            confirm={addCoverage.bind(null, policy.id)}
          >
            {add && <FromAi suggestion={add} />}
            <label className="block space-y-1 text-sm">
              <span>Coverage</span>
              <select name="code" className="h-9 w-full rounded-md border bg-background px-2">
                <option value="CYBER">
                  {RATING_V1.CYBER.name}, {RATING_V1.CYBER.limitLabel}, {formatMoney(RATING_V1.CYBER.annualCents)} a year
                </option>
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              <span>Effective date</span>
              <Input type="date" name="effectiveDate" min={policy.termStart} max={lastDay} defaultValue={add?.effectiveDate} required />
              <span className="block text-xs text-muted-foreground">
                Inside the term, {formatDate(policy.termStart)} to {formatDate(policy.termEnd)}. It runs to the term end.
              </span>
            </label>
            <label className="block space-y-1 text-sm">
              <span>Reason</span>
              <Input name="reason" required placeholder="e.g. Customer asked for Cyber" defaultValue={add?.reason} />
            </label>
          </MoneyDialog>
        )}
        {!cancelled && liveCyber && (
          <MoneyDialog
            key={correct?.id ?? "correct"}
            defaultOpen={Boolean(correct)}
            trigger="Correct effective date"
            title="Correct Cyber's effective date"
            confirmLabel="Confirm and post"
            preview={previewCorrection.bind(null, policy.id)}
            confirm={correctEffectiveDate.bind(null, policy.id)}
          >
            <input type="hidden" name="coverageId" value={liveCyber.id} />
            {correct && <FromAi suggestion={correct} />}
            <p className="text-sm">
              {liveCyber.name} now starts on <strong>{formatDate(liveCyber.effectiveDate)}</strong>. Its charge is reversed and re-rated from
              the new date to the term end. General Liability always starts on the term start.
            </p>
            <label className="block space-y-1 text-sm">
              <span>New effective date</span>
              <Input type="date" name="newEffectiveDate" min={policy.termStart} max={lastDay} defaultValue={correct?.effectiveDate} required />
            </label>
            <label className="block space-y-1 text-sm">
              <span>Reason</span>
              <Input name="reason" required placeholder="e.g. Customer gave the wrong start date" defaultValue={correct?.reason} />
            </label>
          </MoneyDialog>
        )}
        {!cancelled && (
          <MoneyDialog
            key={cancel?.id ?? "cancel"}
            defaultOpen={Boolean(cancel)}
            trigger="Cancel policy"
            title="Cancel the policy"
            confirmLabel="Confirm cancellation"
            preview={previewCancellation.bind(null, policy.id)}
            confirm={cancelPolicy.bind(null, policy.id)}
          >
            {cancel && <FromAi suggestion={cancel} />}
            <p className="text-sm">
              Pro-rata, no penalty: each coverage returns its unused days. The policy is cancelled as soon as you confirm, and any credit left is
              refunded through Stripe.
            </p>
            <label className="block space-y-1 text-sm">
              <span>Cancel date</span>
              <Input type="date" name="cancelDate" min={policy.termStart} max={lastDay} defaultValue={cancel?.effectiveDate} required />
              <span className="block text-xs text-muted-foreground">
                Inside the term. {formatDate(policy.termStart)} returns everything.
              </span>
            </label>
            <label className="block space-y-1 text-sm">
              <span>Reason</span>
              <Input name="reason" required placeholder="e.g. Customer closed the business" defaultValue={cancel?.reason} />
            </label>
          </MoneyDialog>
        )}
        {ws.refundableCreditCents > 0 && (
          <ActionButton
            action={refundCredit.bind(null, policy.id, ws.refundableCreditCents)}
            label={`Refund credit ${formatMoney(ws.refundableCreditCents)}`}
            pendingLabel="Refunding…"
          />
        )}
      </div>

      {aiOn && <EmailToAction policyId={policy.id} />}

      <Card>
        <CardHeader>
          <CardTitle>Coverages</CardTitle>
        </CardHeader>
        <CardContent>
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
                <TableRow key={c.id} className={c.supersededBy ? "text-muted-foreground" : undefined}>
                  <TableCell>
                    {c.name} <span className="text-xs text-muted-foreground">({c.code})</span>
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
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            Payments{ws.refunds.length > 0 && " and refunds"} <span className="text-sm font-normal text-muted-foreground">· payable now <Money cents={ws.payableNowCents} /></span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {ws.payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No payments yet.</p>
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
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {ws.payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-mono">{p.displayId}</TableCell>
                    <TableCell>{p.method === "us_bank_account" ? "Bank" : "Card"}</TableCell>
                    <TableCell>
                      <StatusBadge status={p.status} />
                    </TableCell>
                    <TableCell>
                      <StripeLink id={p.stripePaymentIntentId} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money cents={p.amountCents} />
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{formatMoment(p.createdAt)}</TableCell>
                    <TableCell className="max-w-xs text-sm whitespace-normal text-muted-foreground">{p.failureMessage ?? ""}</TableCell>
                    <TableCell>{p.status === "pending" && p.method === "us_bank_account" && <CancelPendingPaymentButton paymentId={p.id} />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {ws.refunds.length > 0 && (
            <Table className="mt-4">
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
                    <TableCell className="font-mono">{r.displayId}</TableCell>
                    <TableCell className="font-mono">{r.paymentDisplayId}</TableCell>
                    <TableCell>
                      <StatusBadge status={r.status} />
                    </TableCell>
                    <TableCell>
                      <StripeLink id={r.stripeRefundId} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Money cents={r.amountCents} />
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{formatMoment(r.createdAt)}</TableCell>
                    <TableCell className="max-w-xs text-sm whitespace-normal text-muted-foreground">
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
        </CardContent>
      </Card>

      <Tabs defaultValue="timeline">
        <TabsList>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="statement">Statement</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
        </TabsList>
        <TabsContent value="timeline">
          <PolicyTimeline timeline={ws.timeline} />
        </TabsContent>
        <TabsContent value="statement">
          <StatementTable rows={ws.statement} traces={traceStatement(ws, "broker")} />
        </TabsContent>
        <TabsContent value="documents" className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-muted-foreground">Each document is rendered once and emailed to the Mailtrap sandbox; Check emails reads the sandbox back.</p>
            <ActionButton action={checkEmails.bind(null, policy.id)} label="Check emails" pendingLabel="Checking…" size="sm" />
          </div>
          {ws.documents.length === 0 ? (
            <p className="text-sm text-muted-foreground">No documents yet.</p>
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
                      <a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer" className="font-mono underline underline-offset-4">
                        {d.displayId}
                      </a>
                    </TableCell>
                    <TableCell>{DOCUMENT_KIND[d.kind]}</TableCell>
                    <TableCell className="font-mono">{d.transactionDisplayId}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{formatMoment(d.createdAt)}</TableCell>
                    <TableCell className="text-sm">{d.email?.toEmail ?? "Not emailed"}</TableCell>
                    <TableCell>{d.email && <StatusBadge status={d.email.status} />}</TableCell>
                    <TableCell className="max-w-xs text-sm whitespace-normal text-muted-foreground">
                      {d.email?.status === "failed" ? d.email.error : <span className="font-mono">{d.email?.mailtrapMessageId}</span>}
                    </TableCell>
                    <TableCell>{d.email?.status === "failed" && <ActionButton action={resendEmail.bind(null, d.email.id)} label="Resend" pendingLabel="Sending…" size="sm" />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
