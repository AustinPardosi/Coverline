import { StyleSheet, Text, View } from "@react-pdf/renderer";
import type { Cents, IsoDate } from "@/domain/types";
import { formatDate, formatRevenue } from "@/lib/format";
import { Frame, money, render, s, Section, type Head } from "./parts";

export type DeclarationsProps = {
  head: Head;
  renewalOf?: string; // the policy number this one renews
  termStart: IsoDate;
  termEnd: IsoDate;
  termDays: number;
  revenueCents: Cents; // the rating basis
  coverages: { name: string; limitLabel: string; effectiveDate: IsoDate; endDate: IsoDate; annualPremiumCents: Cents; chargedCents: Cents; coveredDays: number; rating: string }[];
  totalCents: Cents;
};

const col = StyleSheet.create({
  coverage: { width: "22%" },
  limit: { width: "30%" },
  period: { width: "24%" },
  money: { width: "12%", textAlign: "right" },
});

/** T1: what the policy covers, for how long, and what it costs. */
export function Declarations(p: DeclarationsProps) {
  return (
    <Frame title="Policy declarations" head={p.head}>
      <Section label="Policy period">
        <Text>{`${formatDate(p.termStart)} to ${formatDate(p.termEnd)} (${p.termDays} days). Coverage starts on the first day and ends at the start of the last.`}</Text>
        {p.renewalOf && <Text>{`Renewal of ${p.renewalOf}, which ends as this period starts.`}</Text>}
      </Section>

      <Section label="Coverages and premium">
        <View style={[s.row, s.head]}>
          <Text style={col.coverage}>Coverage</Text>
          <Text style={col.limit}>Limit</Text>
          <Text style={col.period}>Covered</Text>
          <Text style={col.money}>Annual</Text>
          <Text style={col.money}>Premium</Text>
        </View>
        {p.coverages.map((c) => (
          <View key={c.name} style={s.row}>
            <Text style={col.coverage}>{c.name}</Text>
            <Text style={col.limit}>{c.limitLabel}</Text>
            <Text style={col.period}>{`${formatDate(c.effectiveDate)} to ${formatDate(c.endDate)}`}</Text>
            <Text style={col.money}>{money(c.annualPremiumCents)}</Text>
            <Text style={col.money}>{money(c.chargedCents)}</Text>
          </View>
        ))}
        <View style={s.total}>
          <Text>{`Total premium ${money(p.totalCents)}`}</Text>
        </View>
      </Section>

      <Section label="How the annual premium is rated">
        <Text>{`Rated on annual revenue of ${formatRevenue(p.revenueCents)}, per $1,000 of revenue:`}</Text>
        {p.coverages.map((c) => (
          <Text key={c.name}>{`${c.name}: ${c.rating}`}</Text>
        ))}
      </Section>

      <Section label="How the premium is worked out">
        {p.coverages.map((c) => (
          <Text key={c.name}>{`${c.name}: ${money(c.annualPremiumCents)} × ${c.coveredDays} ÷ ${p.termDays} days = ${money(c.chargedCents)}`}</Text>
        ))}
        <Text style={s.muted}>Rounded half up to the cent. Every amount appears as a line on your statement in Coverline.</Text>
      </Section>
    </Frame>
  );
}

export const renderDeclarations = (props: DeclarationsProps) => render(<Declarations {...props} />);
