import { Text } from "@react-pdf/renderer";
import { SHORT_RATE } from "@/domain/rating";
import type { CancellationBasis, Cents, IsoDate } from "@/domain/types";
import { formatDate } from "@/lib/format";
import { Frame, Lines, money, render, s, Section, type Head, type Line } from "./parts";

export type CancellationNoticeProps = {
  head: Head;
  cancelDate: IsoDate;
  basis?: CancellationBasis; // pro-rata unless the insured asked (short-rate)
  reason: string;
  lines: Line[]; // one return premium per coverage with something to return
  netCents: Cents;
  refunds: { paymentDisplayId: string; amountCents: Cents }[]; // started right after this was recorded
  balanceAfterCents: Cents;
};

/** T4: the cancellation, the premium returned for the unused days, and the refund. */
export function CancellationNotice(p: CancellationNoticeProps) {
  return (
    <Frame title="Cancellation notice" head={p.head}>
      <Section label="Cancellation">
        <Text>{`Your policy is cancelled, effective ${formatDate(p.cancelDate)}.`}</Text>
        <Text>
          {p.basis === "short_rate"
            ? `You asked to cancel, so the short-rate rule applies: ${SHORT_RATE.returnPercent}% of the premium for the unused days comes back, and at least ${SHORT_RATE.minimumEarnedPercent}% of each coverage's premium is kept.`
            : "Cancellation is pro-rata with no penalty: you pay only for the days you were covered."}
        </Text>
        <Text style={s.muted}>{`Reason: ${p.reason}`}</Text>
      </Section>
      <Section label="Premium returned">
        {p.lines.length > 0 ? <Lines lines={p.lines} totalLabel="Total returned" totalCents={p.netCents} /> : <Text>No premium is returned: every covered day was used.</Text>}
      </Section>
      <Section label="Refund">
        {p.refunds.map((r) => (
          <Text key={r.paymentDisplayId}>{`Refund of ${money(r.amountCents)} to payment ${r.paymentDisplayId}, through Stripe, to the card or bank account that paid it.`}</Text>
        ))}
        {p.refunds.length === 0 && (
          <Text>{p.balanceAfterCents > 0 ? `Still due after the cancellation: ${money(p.balanceAfterCents)}.` : "Nothing is refunded and nothing more is due."}</Text>
        )}
      </Section>
    </Frame>
  );
}

export const renderCancellationNotice = (props: CancellationNoticeProps) => render(<CancellationNotice {...props} />);
