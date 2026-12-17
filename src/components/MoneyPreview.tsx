import { Money } from "@/components/Money";
import { formatDate, formatFormula } from "@/lib/format";
import type { MoneyPreview as Preview } from "@/server/services/policyService";

/** Every line a money action will post, with its formula, then the net change, the balance before and after, and any refund. */
export function MoneyPreview({ preview }: { preview: Preview }) {
  return (
    <div className="space-y-3 text-sm">
      <ul className="space-y-3">
        {preview.lines.map((line, i) => (
          <li key={i} className="flex justify-between gap-4">
            <span>
              {line.description}
              <span className="block text-xs text-muted-foreground">
                {formatFormula(line.calc)} · effective {formatDate(line.effectiveDate)}
              </span>
            </span>
            <Money cents={line.amountCents} signed />
          </li>
        ))}
      </ul>
      <dl className="space-y-1 border-t pt-3">
        <div className="flex justify-between font-medium">
          <dt>Net change</dt>
          <dd>
            <Money cents={preview.netCents} signed />
          </dd>
        </div>
        <div className="flex justify-between text-muted-foreground">
          <dt>Balance now</dt>
          <dd>
            <Money cents={preview.balanceCents} />
          </dd>
        </div>
        <div className="flex justify-between font-medium">
          <dt>{preview.newBalanceCents < 0 ? "Credit after" : "Amount due after"}</dt>
          <dd>
            <Money cents={Math.abs(preview.newBalanceCents)} />
          </dd>
        </div>
        {preview.refunds?.map((r) => (
          <div key={r.paymentDisplayId} className="flex justify-between font-medium">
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
