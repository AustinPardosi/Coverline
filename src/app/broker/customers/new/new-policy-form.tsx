"use client";

import { useActionState, useState, useTransition } from "react";
import { Money } from "@/components/Money";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { planIssue } from "@/domain/engine";
import { RATING_V1 } from "@/domain/rating";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { createCustomerAndIssuePolicy } from "@/server/actions/policyActions";

/** The engine is pure, so the preview runs it in the browser; the server re-plans and compares on submit. */
function preview(termStart: string, includeCyber: boolean) {
  try {
    return termStart ? planIssue({ termStart, includeCyber }) : null;
  } catch {
    return null;
  }
}

function Field({ id, label, className, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className={cn("space-y-2", className)}>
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
  const plan = preview(termStart, includeCyber);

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
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="termStartDate" label="Term start" type="date" required value={termStart} onChange={(e) => setTermStart(e.target.value)} />
              <div className="space-y-2">
                <Label htmlFor="termEnd">Term end (12 months)</Label>
                <Input id="termEnd" readOnly disabled value={plan ? formatDate(plan.termEnd) : ""} placeholder="Set by the term start" />
              </div>
            </div>
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" checked disabled className="mt-1" />
              <span>
                General Liability, {RATING_V1.GL.limitLabel}, {formatMoney(RATING_V1.GL.annualCents)} a year
                <span className="block text-muted-foreground">Always included, for the whole term.</span>
              </span>
            </label>
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" name="includeCyber" checked={includeCyber} onChange={(e) => setIncludeCyber(e.target.checked)} className="mt-1" />
              <span>
                Cyber Liability, {RATING_V1.CYBER.limitLabel}, {formatMoney(RATING_V1.CYBER.annualCents)} a year
                <span className="block text-muted-foreground">Optional, from the term start. It can also be added later.</span>
              </span>
            </label>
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
              <ul className="space-y-3 text-sm">
                {plan.entries.map((e) => (
                  <li key={e.coverageRef} className="flex justify-between gap-4">
                    <span>
                      {e.description}
                      <span className="block text-xs text-muted-foreground">
                        {formatMoney(e.calc.annualPremiumCents)} × {e.calc.coveredDays} ÷ {e.calc.termDays}
                      </span>
                    </span>
                    <Money cents={e.amountCents} signed />
                  </li>
                ))}
              </ul>
              <div className="flex justify-between border-t pt-3 font-medium">
                <span>Amount due at issue</span>
                <Money cents={plan.netCents} />
              </div>
              <input type="hidden" name="expectedNetCents" value={plan.netCents} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Pick a term start to see the premium.</p>
          )}
          {state && !state.ok && (
            <p role="alert" className="text-sm text-destructive">
              {state.error.message}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={!plan || pending}>
            {pending ? "Issuing…" : "Issue policy"}
          </Button>
        </CardContent>
      </Card>
    </form>
  );
}
