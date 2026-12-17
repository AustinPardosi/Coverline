import { Text } from "@react-pdf/renderer";
import type { Cents, IsoDate } from "@/domain/types";
import { formatDate } from "@/lib/format";
import { Frame, Lines, render, s, Section, type Head, type Line } from "./parts";

export type EndorsementProps = {
  head: Head;
  change: string; // one plain sentence: what changed, with the old and new dates for a correction
  effectiveDate: IsoDate;
  reason: string;
  lines: Line[];
  netCents: Cents;
};

/** T2 (coverage added) and T3 (effective date corrected): the change and the ledger lines it posted. */
export function Endorsement(p: EndorsementProps) {
  return (
    <Frame title="Endorsement" head={p.head}>
      <Section label="What changed">
        <Text>{p.change}</Text>
        <Text style={s.muted}>{`Effective ${formatDate(p.effectiveDate)}. Reason: ${p.reason}`}</Text>
      </Section>
      <Section label="Premium change">
        <Lines lines={p.lines} totalLabel="Net change" totalCents={p.netCents} />
        <Text style={s.muted}>
          {p.netCents > 0 ? "The net change is added to what you owe." : p.netCents < 0 ? "The net change is a credit on your policy." : "Nothing changes in what you owe."}
        </Text>
      </Section>
    </Frame>
  );
}

export const renderEndorsement = (props: EndorsementProps) => render(<Endorsement {...props} />);
