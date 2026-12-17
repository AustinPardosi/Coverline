import { notFound } from "next/navigation";
import { CancelPendingPaymentButton } from "@/components/CancelPendingPaymentButton";
import { Money } from "@/components/Money";
import { PolicyTimeline } from "@/components/PolicyTimeline";
import { StatementTable } from "@/components/StatementTable";
import { StatusBadge } from "@/components/StatusBadge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DEMO_PASSWORD } from "@/lib/demo";
import { formatDate, formatMoment } from "@/lib/format";
import { requireRole } from "@/server/auth/guards";
import { getPolicyWorkspace } from "@/server/services/policyService";

export default async function PolicyWorkspacePage({ params, searchParams }: PageProps<"/broker/policies/[id]">) {
  await requireRole("broker");
  const [{ id }, { issued }] = await Promise.all([params, searchParams]);
  const ws = await getPolicyWorkspace(id);
  if (!ws) notFound();
  const { policy, customer } = ws;
  const cancelled = policy.status === "cancelled";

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
            <StatusBadge status={policy.status} />
          </div>
          <p>
            {customer.legalName} <span className="text-sm text-muted-foreground">· {customer.displayId}</span>
          </p>
          <p className="text-sm text-muted-foreground">
            Term {formatDate(policy.termStart)} to {formatDate(policy.termEnd)} ({policy.termDays} days)
            {policy.cancelEffectiveDate && ` · cancelled, effective ${formatDate(policy.cancelEffectiveDate)}`}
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
            Payments <span className="text-sm font-normal text-muted-foreground">· payable now <Money cents={ws.payableNowCents} /></span>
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
        </CardContent>
      </Card>

      <Tabs defaultValue="timeline">
        <TabsList>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="statement">Statement</TabsTrigger>
        </TabsList>
        <TabsContent value="timeline">
          <PolicyTimeline timeline={ws.timeline} />
        </TabsContent>
        <TabsContent value="statement">
          <StatementTable rows={ws.statement} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
