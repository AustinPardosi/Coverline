import { CircleAlert, CircleCheck, CircleX } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Logo } from "@/components/Logo";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatMoment } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CertificateCoverage } from "@/server/db/schema";
import { verifyCertificate } from "@/server/services/certificateService";

// Public on purpose: whoever holds the certificate opens this link without an account. The proxy only guards /broker and /account.
export const metadata: Metadata = { title: "Check a certificate · Coverline", robots: { index: false, follow: false } };

function CoverageTable({ caption, coverage }: { caption: string; coverage: CertificateCoverage[] }) {
  return (
    <section className="space-y-2">
      <h2 className="text-label text-ink-muted">{caption}</h2>
      <div className="rounded-md border border-line bg-surface">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Coverage</TableHead>
              <TableHead>Limits</TableHead>
              <TableHead>Effective</TableHead>
              <TableHead>Expires</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {coverage.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="text-ink-muted">
                  No coverage was in force for even a day: the policy was cancelled from its start.
                </TableCell>
              </TableRow>
            )}
            {coverage.map((c) => (
              <TableRow key={`${c.code}:${c.effectiveDate}`}>
                <TableCell className="font-medium">{c.name}</TableCell>
                <TableCell>{c.limitLabel}</TableCell>
                <TableCell>{formatDate(c.effectiveDate)}</TableCell>
                <TableCell>{formatDate(c.endDate)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

export default async function VerifyPage({ params }: PageProps<"/verify/[id]">) {
  const now = new Date();
  const v = await verifyCertificate((await params).id, now.toISOString().slice(0, 10));
  if (!v) notFound();

  const verdict = {
    as_issued: () => ({ icon: CircleCheck, tone: "text-status-paid", title: "Matches the policy", text: "The policy's coverage is the same as on this certificate." }),
    changed: () => ({ icon: CircleAlert, tone: "text-status-pending", title: "Coverage changed since this certificate was issued", text: "The policy is active, but its coverage is now different. Compare the two below." }),
    cancelled: () => ({ icon: CircleX, tone: "text-status-failed", title: "Policy cancelled", text: `Cancelled effective ${formatDate(v.cancelEffectiveDate!)}. Coverage ends on that date.` }),
    expired: () => ({ icon: CircleX, tone: "text-status-failed", title: "Policy expired", text: `The policy period ended on ${formatDate(v.termEnd)}.` }),
  }[v.status]();

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 space-y-8 px-4 py-8 sm:px-6 sm:py-10">
      <Logo className="h-7 w-auto" />
      <div className="space-y-1">
        <h1 className="text-display">Certificate {v.displayId}</h1>
        <p className="text-ink-muted">
          For {v.insuredName}, issued to {v.holderName} on {formatMoment(v.issuedAt)}
        </p>
      </div>

      <div role="status" className={cn("flex gap-3 rounded-md border border-current/40 bg-surface p-4", verdict.tone)}>
        <verdict.icon className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />
        <div>
          <p className="font-medium">{verdict.title}</p>
          <p className="text-sm text-ink">{verdict.text}</p>
        </div>
      </div>

      <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
        {[
          ["Named insured", v.insuredName],
          ["Policy", v.policyNumber],
          ["Certificate holder", v.holderName],
          ["Additional insured", v.additionalInsured ? "Yes, on General Liability" : "No"],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-label text-ink-muted">{label}</dt>
            <dd className={label === "Policy" ? "font-mono" : undefined}>{value}</dd>
          </div>
        ))}
      </dl>

      <CoverageTable caption="On the certificate" coverage={v.issued} />
      {(v.status === "changed" || v.status === "cancelled") && <CoverageTable caption="On the policy now" coverage={v.current} />}

      <p className="border-t border-line pt-4 text-xs text-ink-muted">
        Checked {formatMoment(now)}. Coverline test sandbox: a demo, not real insurance. A certificate is for information only and does not change the policy.
      </p>
    </main>
  );
}
