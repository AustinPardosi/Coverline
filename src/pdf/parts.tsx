import { Document, Font, G, Page, Path, StyleSheet, Svg, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { ReactElement, ReactNode } from "react";
import type { Calc, Cents } from "@/domain/types";
import { formatFormula, formatMoment, formatMoney } from "@/lib/format";

// Built-in Helvetica covers WinAnsi only: it has no "−" (U+2212), so amounts and formulas print an ASCII "-".
Font.registerHyphenationCallback((word) => [word]); // wrap at spaces, never "ag-gregate"
export const ascii = (text: string) => text.replaceAll("−", "-");
export const money = (cents: Cents, signed = false) => ascii(formatMoney(cents, { signed }));

export type Insured = { legalName: string; addressLine1?: string | null; city?: string | null; state?: string | null; postalCode?: string | null };
export type Head = { policyNumber: string; transactionDisplayId?: string; certificateDisplayId?: string; recordedAt: Date; insured: Insured }; // neither: a statement as of recordedAt
export type Line = { description: string; calc: Calc | null; amountCents: Cents; type?: string }; // type: a reversal's formula is −(…)

// Design-system colours: ink, ink-muted, brand teal, line, marigold.
export const C = { ink: "#16201f", muted: "#5b6461", brand: "#155a52", line: "#dcd6c9", marigold: "#e8a33d" };

export const s = StyleSheet.create({
  page: { padding: 48, paddingBottom: 64, fontSize: 10, fontFamily: "Helvetica", color: C.ink },
  masthead: { flexDirection: "row", alignItems: "center", borderBottom: `2 solid ${C.brand}`, paddingBottom: 8, marginBottom: 18 },
  banner: { fontSize: 8, color: C.muted, marginLeft: 10 },
  title: { fontSize: 18, fontFamily: "Helvetica-Bold", color: C.brand, marginBottom: 2 },
  muted: { color: C.muted },
  section: { marginTop: 18 },
  label: { fontSize: 8, color: C.brand, fontFamily: "Helvetica-Bold", textTransform: "uppercase", marginBottom: 3 },
  row: { flexDirection: "row", borderBottom: `0.5 solid ${C.line}`, paddingVertical: 5 },
  head: { fontFamily: "Helvetica-Bold" },
  grow: { flexGrow: 1, flexShrink: 1, paddingRight: 12 },
  amount: { width: 80, textAlign: "right" },
  total: { flexDirection: "row", justifyContent: "flex-end", marginTop: 8, fontFamily: "Helvetica-Bold" },
  footer: { position: "absolute", bottom: 36, left: 48, right: 48, fontSize: 8, color: C.muted, borderTop: `0.5 solid ${C.line}`, paddingTop: 6 },
});

/** The Coverline mark (design-system/assets/Logos/coverline-mark.svg): the canopy arc over the policy line. */
function Mark() {
  return (
    <Svg viewBox="0 0 35.41 19" style={{ width: 30, height: 16 }}>
      <G transform="translate(1.703 -8.5)">
        <Path d="M2.297 21.399A15 15 0 0 1 29.703 21.399" fill="none" stroke={C.marigold} strokeWidth={4} strokeLinecap="round" />
        <Path d="M9 23.5H23" fill="none" stroke={C.ink} strokeWidth={4} strokeLinecap="round" />
      </G>
    </Svg>
  );
}

const stamp = (head: Head) =>
  head.transactionDisplayId ? `transaction ${head.transactionDisplayId} recorded` : head.certificateDisplayId ? `certificate ${head.certificateDisplayId} issued` : "statement as of";

/** Every Coverline document: the sandbox banner, its title, the transaction that made it (or the moment of a statement), the insured, a footer. */
export function Frame({ title, head, children }: { title: string; head: Head; children: ReactNode }) {
  const { insured } = head;
  const address = [insured.addressLine1, [insured.city, insured.state].filter(Boolean).join(", "), insured.postalCode].filter(Boolean).join(" · ");
  return (
    <Document title={`${title} ${head.policyNumber}`} author="Coverline">
      <Page size="LETTER" style={s.page}>
        <View style={s.masthead}>
          <Mark />
          <Text style={s.banner}>Coverline test sandbox. This is a demo document, not real insurance.</Text>
        </View>
        <Text style={s.title}>{title}</Text>
        <Text style={s.muted}>
          {`Startup Liability · policy ${head.policyNumber} · ${stamp(head)} ${formatMoment(head.recordedAt)}`}
        </Text>
        <Section label="Named insured">
          <Text>{insured.legalName}</Text>
          {address && <Text style={s.muted}>{address}</Text>}
        </Section>
        {children}
        <Text style={s.footer} fixed>{`${head.policyNumber} · ${head.transactionDisplayId ?? head.certificateDisplayId ?? "Statement"} · Coverline (test sandbox)`}</Text>
      </Page>
    </Document>
  );
}

export function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={s.section}>
      <Text style={s.label}>{label}</Text>
      {children}
    </View>
  );
}

/** Ledger lines as the statement shows them: what happened, how it was worked out, the signed amount. */
export function Lines({ lines, totalLabel, totalCents }: { lines: Line[]; totalLabel: string; totalCents: Cents }) {
  return (
    <View>
      {lines.map((l) => (
        <View key={l.description} style={s.row} wrap={false}>
          <View style={s.grow}>
            <Text>{l.description}</Text>
            {l.calc && <Text style={s.muted}>{ascii(formatFormula(l.calc, l.type))}</Text>}
          </View>
          <Text style={s.amount}>{money(l.amountCents, true)}</Text>
        </View>
      ))}
      <View style={s.total}>
        <Text>{`${totalLabel} ${money(totalCents, true)}`}</Text>
      </View>
    </View>
  );
}

/** Rendered once, when the transaction is recorded; the bytes are stored and never rendered again. */
export const render = (document: ReactElement<{ title: string }>) => renderToBuffer(document as Parameters<typeof renderToBuffer>[0]);
