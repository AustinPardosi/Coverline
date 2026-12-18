"use client";

import { useActionState, useState, useTransition } from "react";
import { Money } from "@/components/Money";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { planIssue } from "@/domain/engine";
import { DEMO_REVENUE_CENTS, rate, RATING } from "@/domain/rating";
import { formatDate, formatFormula, formatMoney, formatRating } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createCustomerAndIssuePolicy } from "@/server/actions/policyActions";

/** Whole dollars typed by the broker → cents, or null until it is a revenue the action accepts. */
function revenueCents(dollars: string): number | null {
  const n = Number(dollars);
  return Number.isSafeInteger(n) && n >= 1 && n <= 1_000_000_000 ? n * 100 : null;
}

/** The engine is pure, so the preview runs it in the browser; the server re-plans and compares on submit. */
function preview(termStart: string, includeCyber: boolean, annualRevenueCents: number | null) {
  try {
    return termStart && annualRevenueCents ? planIssue({ termStart, includeCyber, annualRevenueCents }) : null;
  } catch {
    return null;
  }
}

/** A coverage card's price: the annual premium and the worksheet line it came from. */
function Rated({ code, revenue }: { code: "GL" | "CYBER"; revenue: number | null }) {
  if (!revenue) return <span className="block text-xs text-ink-muted">Enter the annual revenue to rate it.</span>;
  const r = rate(code, revenue);
  return (
    <>
      <span className="block font-mono font-medium">{formatMoney(r.annualCents)} a year</span>
      <span className="block font-mono text-xs text-ink-muted">{formatRating(r)}</span>
    </>
  );
}

function Field({ id, label, className, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} {...props} />
    </div>
  );
}

export function NewPolicyForm() {
  const [state, formAction] = useActionState(createCustomerAndIssuePolicy, null);
  const [pending, startTransition] = useTransition();
  const [termStart, setTermStart] = useState("");
  const [includeCyber, setIncludeCyber] = useState(false);
  const [revenue, setRevenue] = useState(String(DEMO_REVENUE_CENTS / 100));
  const revenueInCents = revenueCents(revenue);
  const plan = preview(termStart, includeCyber, revenueInCents);

  return (
    <form
      // Submitted by hand so a refusal keeps what the broker typed (a form action would reset the fields).
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="grid items-start gap-6 lg:grid-cols-[1fr_24rem]"
    >
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Customer</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field id="legalName" label="Legal name" required className="sm:col-span-2" />
            <Field id="email" label="Email (also the policyholder login)" type="email" required />
            <Field id="industry" label="Industry" />
            <Field id="addressLine1" label="Address" />
            <Field id="city" label="City" />
            <Field id="state" label="State" />
            <Field id="postalCode" label="Postal code" />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Term and coverages</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="annualRevenue">Annual revenue (US$, whole dollars)</Label>
              <Input id="annualRevenue" name="annualRevenue" type="number" inputMode="numeric" min={1} max={1_000_000_000} step={1} required value={revenue} onChange={(e) => setRevenue(e.target.value)} className="font-mono sm:max-w-64" />
              <p className="text-xs text-ink-muted">
                The rating basis: {formatMoney(RATING.GL.ratePerThousandCents)} (GL) and {formatMoney(RATING.CYBER.ratePerThousandCents)} (Cyber) per $1,000 of revenue, minimum {formatMoney(RATING.GL.minimumCents)} and{" "}
                {formatMoney(RATING.CYBER.minimumCents)} a year.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="termStartDate" label="Term start" type="date" required value={termStart} onChange={(e) => setTermStart(e.target.value)} />
              <div className="space-y-1.5">
                <Label htmlFor="termEnd">Term end (12 months)</Label>
                <Input id="termEnd" readOnly disabled value={plan ? formatDate(plan.termEnd) : ""} placeholder="Set by the term start" />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex items-start gap-3 rounded-md border border-brand/40 bg-brand-tint/60 p-4 text-sm">
                <input type="checkbox" checked disabled className="mt-0.5 size-4" />
                <span className="space-y-1">
                  <span className="block font-medium">General Liability</span>
                  <span className="block text-ink-muted">{RATING.GL.limitLabel}</span>
                  <Rated code="GL" revenue={revenueInCents} />
                  <span className="block text-xs text-ink-muted">Always included, for the whole term.</span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-md border border-line-strong/50 p-4 text-sm transition-colors hover:border-brand has-checked:border-brand/40 has-checked:bg-brand-tint/60">
                <input type="checkbox" name="includeCyber" checked={includeCyber} onChange={(e) => setIncludeCyber(e.target.checked)} className="mt-0.5 size-4" />
                <span className="space-y-1">
                  <span className="block font-medium">Cyber Liability</span>
                  <span className="block text-ink-muted">{RATING.CYBER.limitLabel}</span>
                  <Rated code="CYBER" revenue={revenueInCents} />
                  <span className="block text-xs text-ink-muted">Optional, from the term start. It can also be added later.</span>
                </span>
              </label>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="lg:sticky lg:top-6">
        <CardHeader>
          <CardTitle>Premium preview</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {plan ? (
            <>
              <ul className="divide-y divide-line/70 overflow-hidden rounded-md bg-brand-tint text-sm">
                {plan.entries.map((e) => (
                  <li key={e.coverageRef} className="flex justify-between gap-4 px-3 py-2.5">
                    <span>
                      {e.description}
                      <span className="block font-mono text-xs text-ink-muted">{formatFormula(e.calc)}</span>
                    </span>
                    <Money cents={e.amountCents} signed />
                  </li>
                ))}
              </ul>
              <div className="flex items-baseline justify-between gap-4 px-3">
                <span className="text-label text-status-due">Amount due at issue</span>
                <Money cents={plan.netCents} className="text-2xl text-status-due" />
              </div>
              <input type="hidden" name="expectedNetCents" value={plan.netCents} />
            </>
          ) : (
            <p className="rounded-md border border-dashed border-line-strong/40 px-4 py-8 text-center text-sm text-ink-muted">{revenueInCents ? "Pick a term start to see the premium." : "Enter the annual revenue and the term start to see the premium."}</p>
          )}
          {state && !state.ok && (
            <p role="alert" className="text-sm text-status-failed">
              {state.error.message}
            </p>
          )}
          <Button type="submit" size="lg" className="w-full" disabled={!plan || pending}>
            {pending ? "Issuing…" : "Issue policy"}
          </Button>
        </CardContent>
      </Card>
    </form>
  );
}
