import { Link, StyleSheet, Text, View } from "@react-pdf/renderer";
import { formatDate } from "@/lib/format";
import type { CertificateCoverage } from "@/server/db/schema";
import { C, Frame, render, s, Section, type Head } from "./parts";

export type CertificateProps = {
  head: Head; // certificateDisplayId set
  holder: { name: string; address: string | null };
  description: string | null;
  additionalInsured: boolean;
  coverage: CertificateCoverage[];
  verifyUrl: string;
};

const col = StyleSheet.create({
  coverage: { width: "22%" },
  limit: { width: "34%" },
  policy: { width: "20%" },
  date: { width: "12%" },
  notice: { marginTop: 4, padding: 8, border: `0.5 solid ${C.line}`, fontSize: 9 },
});

/** Proof of coverage for a third party. Not a transaction: it changes nothing on the policy. */
export function Certificate(p: CertificateProps) {
  return (
    <Frame title="Certificate of insurance" head={p.head}>
      <View style={col.notice}>
        <Text>
          This certificate is for information only. It gives the certificate holder no rights, and it does not change, extend or replace the coverage of the policy
          below. The policy itself decides what is covered.
        </Text>
      </View>

      <Section label="Coverage">
        <View style={[s.row, s.head]}>
          <Text style={col.coverage}>Coverage</Text>
          <Text style={col.limit}>Limits</Text>
          <Text style={col.policy}>Policy</Text>
          <Text style={col.date}>Effective</Text>
          <Text style={col.date}>Expires</Text>
        </View>
        {p.coverage.map((c) => (
          <View key={`${c.code}:${c.effectiveDate}`} style={s.row}>
            <Text style={col.coverage}>{c.name}</Text>
            <Text style={col.limit}>{c.limitLabel}</Text>
            <Text style={col.policy}>{p.head.policyNumber}</Text>
            <Text style={col.date}>{formatDate(c.effectiveDate)}</Text>
            <Text style={col.date}>{formatDate(c.endDate)}</Text>
          </View>
        ))}
        {p.additionalInsured && <Text style={{ marginTop: 6 }}>{`Additional insured on General Liability: ${p.holder.name}, where a written contract requires it.`}</Text>}
      </Section>

      {p.description && (
        <Section label="Description of operations">
          <Text>{p.description}</Text>
        </Section>
      )}

      <Section label="Certificate holder">
        <Text>{p.holder.name}</Text>
        {p.holder.address && <Text style={s.muted}>{p.holder.address}</Text>}
      </Section>

      <Section label="Check this certificate">
        <Text>Open this link to see whether the policy still matches this certificate. It says so the same day the coverage changes or the policy is cancelled.</Text>
        <Link src={p.verifyUrl} style={{ marginTop: 4, color: C.brand }}>
          {p.verifyUrl}
        </Link>
      </Section>
    </Frame>
  );
}

export const renderCertificate = (props: CertificateProps) => render(<Certificate {...props} />);
