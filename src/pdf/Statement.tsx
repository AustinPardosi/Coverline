import { Text, View } from "@react-pdf/renderer";
import { balanceTone } from "@/components/Money";
import type { Cents, IsoDate } from "@/domain/types";
import { formatDate, formatMoment } from "@/lib/format";
import { ascii, Frame, money, render, s, Section, type Head } from "./parts";

export type StatementLine = { date: IsoDate; title: string; formula: string | null; amountCents: Cents; balanceCents: Cents; replaced: boolean };

export type StatementProps = {
  head: Head; // no transaction: the statement is as of head.recordedAt
  term: { start: IsoDate; end: IsoDate };
  cancelled: boolean;
  premiumCents: Cents;
  balanceCents: Cents;
  pending: { amountCents: Cents; method: string | null; createdAt: Date }[]; // not on the ledger until they clear
  lines: StatementLine[];
};

const date = { width: 70 };

/** The policyholder's statement: every line in the order it was recorded, how it was worked out, and the running balance. */
export function Statement(p: StatementProps) {
  const closing = balanceTone(p.balanceCents);
  return (
    <Frame title="Statement" head={p.head}>
      <Section label="Summary">
        <Text>{`${p.cancelled ? "Earned premium" : "Policy premium"}: ${money(p.premiumCents)}, for ${formatDate(p.term.start)} to ${formatDate(p.term.end)}.`}</Text>
        <Text>{`${closing.label}: ${money(Math.abs(p.balanceCents))}.`}</Text>
        {p.pending.map((x, i) => (
          <Text key={i} style={s.muted}>
            {`Payment in progress: ${money(x.amountCents)} ${x.method === "us_bank_account" ? "by bank" : "by card"}, started ${formatMoment(x.createdAt)}. It is added below once it clears.`}
          </Text>
        ))}
      </Section>
      <Section label="Every line, in the order it was recorded">
        <View style={[s.row, s.head]}>
          <Text style={date}>Effective</Text>
          <Text style={s.grow}>What happened</Text>
          <Text style={s.amount}>Amount</Text>
          <Text style={s.amount}>Balance</Text>
        </View>
        {p.lines.map((l, i) => (
          <View key={i} style={s.row} wrap={false}>
            <Text style={date}>{formatDate(l.date)}</Text>
            <View style={s.grow}>
              <Text style={l.replaced ? [s.muted, { textDecoration: "line-through" }] : undefined}>{l.title}</Text>
              {l.replaced && <Text style={s.muted}>Replaced by the correction below</Text>}
              {l.formula && <Text style={s.muted}>{ascii(l.formula)}</Text>}
            </View>
            <Text style={s.amount}>{money(l.amountCents, true)}</Text>
            <Text style={s.amount}>{money(l.balanceCents)}</Text>
          </View>
        ))}
        <View style={s.total}>
          <Text>{`${closing.label} ${money(Math.abs(p.balanceCents))}`}</Text>
        </View>
      </Section>
    </Frame>
  );
}

export const renderStatement = (props: StatementProps) => render(<Statement {...props} />);
