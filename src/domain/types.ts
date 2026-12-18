// Pure money types. Cents are integers; dates are 'YYYY-MM-DD' strings (UTC, end exclusive).
export type Cents = number;
export type IsoDate = string;

export type CoverageCode = "GL" | "CYBER";
export type LedgerType =
  | "premium_charge"
  | "premium_reversal"
  | "return_premium"
  | "payment"
  | "refund"
  | "refund_reversal"
  | "dispute" // the card issuer took a payment back (Stripe withdrew the funds): the customer owes it again
  | "dispute_reversal"; // the dispute was won and the funds came back: mirrors the dispute line
export type PaymentStatus = "open" | "pending" | "succeeded" | "failed" | "canceled";
export type RefundStatus = "pending" | "succeeded" | "failed" | "canceled";

/**
 * How a premium line was computed: proRata(annualPremiumCents, coveredDays, termDays) over [from, to).
 * A return premium also carries chargedCents: its amount is -(chargedCents - that pro-rata earned amount).
 * A short-rate cancellation (the insured asked) names its rule: "short_rate" returns 90% of that amount,
 * "minimum_earned" returns chargedCents less the 25% minimum earned premium (SHORT_RATE in rating.ts).
 */
export interface Calc {
  annualPremiumCents: Cents;
  coveredDays: number;
  termDays: number;
  from: IsoDate;
  to: IsoDate;
  chargedCents?: Cents;
  rule?: CancellationRule;
}

/** Who asked to cancel decides the rule: the insurer or broker = pro-rata, the insured = short-rate. */
export type CancellationBasis = "pro_rata" | "short_rate";
export type CancellationRule = "short_rate" | "minimum_earned";

export interface Coverage {
  id: string;
  code: CoverageCode;
  limitLabel: string;
  annualPremiumCents: Cents;
  ratingVersion: string;
  effectiveDate: IsoDate;
  endDate: IsoDate; // exclusive
}

export interface LedgerEntry {
  id: string;
  displayId: string;
  type: LedgerType;
  amountCents: Cents;
  effectiveDate: IsoDate;
  coverageId?: string | null;
  paymentId?: string | null;
  refundId?: string | null;
  reversesEntryId?: string | null;
  calc?: Calc | null;
  description: string;
}

export interface Payment {
  id: string;
  displayId: string;
  amountCents: Cents;
  status: PaymentStatus;
  refundable?: boolean; // false once a dispute makes Stripe refuse refunds on its charge (the dispute's is_charge_refundable)
}

export interface Refund {
  id: string;
  paymentId: string;
  amountCents: Cents;
  status: RefundStatus;
}

export interface PolicyState {
  policy: { id: string; status: "active" | "cancelled"; termStart: IsoDate; termEnd: IsoDate; termDays: number; annualRevenueCents: Cents }; // revenue: the rating exposure
  coverages: Coverage[]; // live ones only (not superseded)
  entries: LedgerEntry[]; // every line, in posting order
  payments: Payment[];
  refunds: Refund[];
}

/** A coverage row the plan creates. `ref` is what PlannedEntry.coverageRef points at: 'new:GL' or 'new:CYBER'. */
export interface NewCoverage extends Omit<Coverage, "id"> {
  ref: string;
}

export interface PlannedEntry {
  type: "premium_charge" | "premium_reversal" | "return_premium";
  amountCents: Cents;
  effectiveDate: IsoDate;
  coverageRef: string; // an existing coverage id, or a NewCoverage ref
  reversesEntryId?: string;
  calc: Calc;
  description: string;
}

export interface Plan {
  entries: PlannedEntry[];
  newCoverages: NewCoverage[];
  supersedeCoverageIds: string[];
  netCents: Cents;
}

export interface StatementRow extends LedgerEntry {
  balanceCents: Cents; // running balance after this line
  reversedByDisplayId: string | null;
}
