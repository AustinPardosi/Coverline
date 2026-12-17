import { Money, balanceTone } from "@/components/Money";
import { formatDate, formatFormula } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { MoneyPreview as Preview } from "@/server/services/policyService";

/** Every line a money action will post (on brand-tint: new lines), then the net change, the balance before and after, and any refund. */
export function MoneyPreview({ preview }: { preview: Preview }) {
  const after = balanceTone(preview.newBalanceCents);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-label text-ink-muted">Lines to post</p>
      <ul className="divide-y divide-line/70 overflow-hidden rounded-md bg-brand-tint">
        {preview.lines.map((line, i) => (
          <li key={i} className="flex justify-between gap-4 px-3 py-2.5">
            <span>
              {line.description}
              <span className="block font-mono text-xs text-ink-muted">
                {formatFormula(line.calc, line.type)} · effective {formatDate(line.effectiveDate)}
              </span>
            </span>
            <Money cents={line.amountCents} signed />
          </li>
        ))}
      </ul>
      <dl className="space-y-1.5 px-3">
        <div className="flex justify-between text-base font-semibold">
          <dt>Net change</dt>
          <dd>
            <Money cents={preview.netCents} signed />
          </dd>
        </div>
        <div className="flex justify-between text-ink-muted">
          <dt>Balance now</dt>
          <dd>
            <Money cents={preview.balanceCents} />
          </dd>
        </div>
        <div className={cn("flex justify-between font-medium", after.className)}>
          <dt>{preview.newBalanceCents === 0 ? "Paid up after" : `${after.label} after`}</dt>
          <dd>
            <Money cents={Math.abs(preview.newBalanceCents)} />
          </dd>
        </div>
        {preview.refunds?.map((r) => (
          <div key={r.paymentDisplayId} className="flex justify-between gap-4 border-t border-line pt-1.5 font-medium">
            <dt>Refunded through Stripe right after, against {r.paymentDisplayId}</dt>
            <dd>
              <Money cents={r.amountCents} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
