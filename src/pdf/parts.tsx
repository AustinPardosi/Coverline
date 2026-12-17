import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { ReactElement, ReactNode } from "react";
import type { Calc, Cents } from "@/domain/types";
import { formatFormula, formatMoment, formatMoney } from "@/lib/format";

// Built-in Helvetica covers WinAnsi only: it has no "−" (U+2212), so amounts and formulas print an ASCII "-".
Font.registerHyphenationCallback((word) => [word]); // wrap at spaces, never "ag-gregate"
const ascii = (text: string) => text.replaceAll("−", "-");
export const money = (cents: Cents, signed = false) => ascii(formatMoney(cents, { signed }));

export type Insured = { legalName: string; addressLine1?: string | null; city?: string | null; state?: string | null; postalCode?: string | null };
export type Head = { policyNumber: string; transactionDisplayId: string; recordedAt: Date; insured: Insured };
export type Line = { description: string; calc: Calc | null; amountCents: Cents };

export const s = StyleSheet.create({
  page: { padding: 48, paddingBottom: 64, fontSize: 10, fontFamily: "Helvetica", color: "#111" },
  banner: { fontSize: 8, color: "#555", borderBottom: "1 solid #ccc", paddingBottom: 6, marginBottom: 18 },
  title: { fontSize: 18, fontFamily: "Helvetica-Bold", marginBottom: 2 },
  muted: { color: "#555" },
  section: { marginTop: 18 },
  label: { fontSize: 8, color: "#555", textTransform: "uppercase", marginBottom: 3 },
  row: { flexDirection: "row", borderBottom: "0.5 solid #ddd", paddingVertical: 5 },
  head: { fontFamily: "Helvetica-Bold" },
  grow: { flexGrow: 1, flexShrink: 1, paddingRight: 12 },
  amount: { width: 80, textAlign: "right" },
  total: { flexDirection: "row", justifyContent: "flex-end", marginTop: 8, fontFamily: "Helvetica-Bold" },
  footer: { position: "absolute", bottom: 36, left: 48, right: 48, fontSize: 8, color: "#555" },
});

/** Every Coverline document: the sandbox banner, its title, the transaction that made it, the insured, a footer. */
export function Frame({ title, head, children }: { title: string; head: Head; children: ReactNode }) {
  const { insured } = head;
  const address = [insured.addressLine1, [insured.city, insured.state].filter(Boolean).join(", "), insured.postalCode].filter(Boolean).join(" · ");
  return (
    <Document title={`${title} ${head.policyNumber}`} author="Coverline">
      <Page size="LETTER" style={s.page}>
        <Text style={s.banner}>Coverline test sandbox. This is a demo document, not real insurance.</Text>
        <Text style={s.title}>{title}</Text>
        <Text style={s.muted}>{`Startup Liability · policy ${head.policyNumber} · transaction ${head.transactionDisplayId} recorded ${formatMoment(head.recordedAt)}`}</Text>
        <Section label="Named insured">
          <Text>{insured.legalName}</Text>
          {address && <Text style={s.muted}>{address}</Text>}
        </Section>
        {children}
        <Text style={s.footer} fixed>{`${head.policyNumber} · ${head.transactionDisplayId} · Coverline (test sandbox)`}</Text>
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
            {l.calc && <Text style={s.muted}>{ascii(formatFormula(l.calc))}</Text>}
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
