import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { Cents, IsoDate } from "@/domain/types";
import { formatDate, formatMoment, formatMoney } from "@/lib/format";

// Built-in Helvetica only covers WinAnsi: keep to plain ASCII plus × ÷ · (no "−" minus sign).
Font.registerHyphenationCallback((word) => [word]); // wrap at spaces, never "ag-gregate"

export type DeclarationsProps = {
  policyNumber: string;
  transactionDisplayId: string;
  issuedAt: Date;
  insured: { legalName: string; addressLine1?: string | null; city?: string | null; state?: string | null; postalCode?: string | null };
  termStart: IsoDate;
  termEnd: IsoDate;
  termDays: number;
  coverages: { name: string; limitLabel: string; effectiveDate: IsoDate; endDate: IsoDate; annualPremiumCents: Cents; chargedCents: Cents; coveredDays: number }[];
  totalCents: Cents;
};

const s = StyleSheet.create({
  page: { padding: 48, fontSize: 10, fontFamily: "Helvetica", color: "#111" },
  banner: { fontSize: 8, color: "#555", borderBottom: "1 solid #ccc", paddingBottom: 6, marginBottom: 18 },
  title: { fontSize: 18, fontFamily: "Helvetica-Bold", marginBottom: 2 },
  muted: { color: "#555" },
  section: { marginTop: 18 },
  label: { fontSize: 8, color: "#555", textTransform: "uppercase", marginBottom: 3 },
  row: { flexDirection: "row", borderBottom: "0.5 solid #ddd", paddingVertical: 5 },
  head: { fontFamily: "Helvetica-Bold" },
  coverage: { width: "22%" },
  limit: { width: "30%" },
  period: { width: "24%" },
  money: { width: "12%", textAlign: "right" },
  total: { flexDirection: "row", justifyContent: "flex-end", marginTop: 8, fontFamily: "Helvetica-Bold" },
  footer: { position: "absolute", bottom: 36, left: 48, right: 48, fontSize: 8, color: "#555" },
});

export function Declarations(p: DeclarationsProps) {
  const address = [p.insured.addressLine1, [p.insured.city, p.insured.state].filter(Boolean).join(", "), p.insured.postalCode].filter(Boolean).join(" · ");
  return (
    <Document title={`Declarations ${p.policyNumber}`} author="Coverline">
      <Page size="LETTER" style={s.page}>
        <Text style={s.banner}>Coverline test sandbox. This is a demo document, not real insurance.</Text>
        <Text style={s.title}>Policy declarations</Text>
        <Text style={s.muted}>
          Startup Liability · policy {p.policyNumber} · issued by transaction {p.transactionDisplayId} on {formatMoment(p.issuedAt)}
        </Text>

        <View style={s.section}>
          <Text style={s.label}>Named insured</Text>
          <Text>{p.insured.legalName}</Text>
          {address && <Text style={s.muted}>{address}</Text>}
        </View>

        <View style={s.section}>
          <Text style={s.label}>Policy period</Text>
          <Text>
            {formatDate(p.termStart)} to {formatDate(p.termEnd)} ({p.termDays} days). Coverage starts on the first day and ends at the start of the last.
          </Text>
        </View>

        <View style={s.section}>
          <Text style={s.label}>Coverages and premium</Text>
          <View style={[s.row, s.head]}>
            <Text style={s.coverage}>Coverage</Text>
            <Text style={s.limit}>Limit</Text>
            <Text style={s.period}>Covered</Text>
            <Text style={s.money}>Annual</Text>
            <Text style={s.money}>Premium</Text>
          </View>
          {p.coverages.map((c) => (
            <View key={c.name} style={s.row}>
              <Text style={s.coverage}>{c.name}</Text>
              <Text style={s.limit}>{c.limitLabel}</Text>
              <Text style={s.period}>
                {formatDate(c.effectiveDate)} to {formatDate(c.endDate)}
              </Text>
              <Text style={s.money}>{formatMoney(c.annualPremiumCents)}</Text>
              <Text style={s.money}>{formatMoney(c.chargedCents)}</Text>
            </View>
          ))}
          <View style={s.total}>
            <Text>Total premium {formatMoney(p.totalCents)}</Text>
          </View>
        </View>

        <View style={s.section}>
          <Text style={s.label}>How the premium is worked out</Text>
          {p.coverages.map((c) => (
            <Text key={c.name}>
              {c.name}: {formatMoney(c.annualPremiumCents)} × {c.coveredDays} ÷ {p.termDays} days = {formatMoney(c.chargedCents)}
            </Text>
          ))}
          <Text style={s.muted}>Rounded half up to the cent. Every amount appears as a line on your statement in Coverline.</Text>
        </View>

        <Text style={s.footer} fixed>
          {p.policyNumber} · {p.transactionDisplayId} · Coverline (test sandbox)
        </Text>
      </Page>
    </Document>
  );
}

/** Rendered once, when the transaction is recorded; the bytes are stored and never rendered again. */
export function renderDeclarations(props: DeclarationsProps): Promise<Buffer> {
  return renderToBuffer(<Declarations {...props} />);
}
