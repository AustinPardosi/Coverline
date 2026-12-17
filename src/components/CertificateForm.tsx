"use client";

import { Download, FileBadge } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { issueCertificate } from "@/server/actions/certificateActions";

/** Who needs proof of coverage, and why. Issuing changes nothing on the policy, so there is no preview step. */
export function CertificateForm({ policyId }: { policyId: string }) {
  const [state, action, pending] = useActionState(issueCertificate.bind(null, policyId), null);
  return (
    <form action={action} className="rounded-md border border-line bg-surface">
      <div className="grid gap-3 p-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="holderName">Who needs it</Label>
          <Input id="holderName" name="holderName" required minLength={2} maxLength={120} placeholder="BigCo Inc." />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="holderAddress">Their address (optional)</Label>
          <Input id="holderAddress" name="holderAddress" maxLength={200} placeholder="1 Market St, San Francisco, CA 94105" />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="description">What it is for (optional)</Label>
          <Input id="description" name="description" maxLength={300} placeholder="Master services agreement" />
        </div>
        <label className="flex cursor-pointer items-start gap-3 text-sm sm:col-span-2">
          <input type="checkbox" name="additionalInsured" className="mt-0.5 size-4" />
          <span>
            <span className="block font-medium">Add them as additional insured on General Liability</span>
            <span className="block text-ink-muted">Only when your contract with them asks for it.</span>
          </span>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line bg-paper/50 px-4 py-2.5">
        <Button type="submit" variant="secondary" size="sm" disabled={pending}>
          <FileBadge />
          {pending ? "Making the certificate…" : "Make certificate"}
        </Button>
        {state?.ok && (
          <a href={`/api/certificates/${state.data.certificateId}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline">
            <Download className="size-4" strokeWidth={1.75} />
            {`Certificate ${state.data.displayId} is ready: download PDF`}
          </a>
        )}
        {state && !state.ok && (
          <p role="alert" className="text-sm text-status-failed">
            {state.error.message}
          </p>
        )}
      </div>
    </form>
  );
}
