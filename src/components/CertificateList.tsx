import { Download, FileBadge, ShieldCheck } from "lucide-react";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { EmptyState } from "@/components/Section";
import { formatMoment } from "@/lib/format";
import type { listCertificates } from "@/server/services/certificateService";

type Certificate = Awaited<ReturnType<typeof listCertificates>>[number];

/** Each certificate: who it is for, who made it, its PDF, and the link its holder can check. */
export function CertificateList({ certificates }: { certificates: Certificate[] }) {
  if (certificates.length === 0) return <EmptyState icon={<FileBadge />}>No certificates yet.</EmptyState>;
  return (
    <ul className="divide-y divide-line rounded-md border border-line bg-surface text-sm">
      {certificates.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
          <span className="flex size-8 items-center justify-center rounded-md bg-paper text-ink-muted">
            <FileBadge className="size-4" strokeWidth={1.75} />
          </span>
          <span>
            <span className="block font-medium">
              {c.holderName}
              {c.additionalInsured && <span className="ml-2 text-xs font-normal text-ink-muted">additional insured</span>}
            </span>
            <span className="block text-xs text-ink-muted">
              <span className="font-mono">{c.displayId}</span> · made by {c.issuedByName} · {formatMoment(c.createdAt)}
            </span>
          </span>
          <span className="ml-auto flex flex-wrap items-center gap-3">
            <a href={`/verify/${c.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
              <ShieldCheck className="size-4" strokeWidth={1.75} />
              Check it
            </a>
            <CopyLinkButton path={`/verify/${c.id}`} label="Copy check link" />
            <a href={`/api/certificates/${c.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
              <Download className="size-4" strokeWidth={1.75} />
              Download PDF
            </a>
          </span>
        </li>
      ))}
    </ul>
  );
}
