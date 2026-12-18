// UI-edge formatting. Money stays integer cents until here; dates stay 'YYYY-MM-DD' strings.
import { type rate, SHORT_RATE } from "@/domain/rating";
import type { Calc } from "@/domain/types";

/** A policy transaction's type as the broker reads it (timeline, trace drawer). */
export const TRANSACTION_LABEL = {
  new_business: "New business",
  renewal: "Renewal",
  add_coverage: "Endorsement: add coverage",
  correct_effective_date: "Correction: effective date",
  change_limit: "Endorsement: change limits",
  remove_coverage: "Endorsement: remove coverage",
  cancellation: "Cancellation",
  reinstatement: "Reinstatement",
} as const;

/** A policy transaction as the policyholder reads it (history, "Why this amount?"). */
export const WHAT_HAPPENED = {
  new_business: "Your policy was issued",
  renewal: "Your policy was renewed",
  add_coverage: "Coverage was added to your policy",
  correct_effective_date: "A start date on your policy was corrected",
  change_limit: "Your General Liability limits were changed",
  remove_coverage: "Coverage was removed from your policy",
  cancellation: "Your policy was cancelled",
  reinstatement: "Your policy was reinstated",
} as const;

/** A document's kind as both broker and policyholder read it. */
export const DOCUMENT_KIND = { declarations: "Declarations", endorsement: "Endorsement", cancellation_notice: "Cancellation notice" } as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 365000 -> '$3,650.00'; negative -> '−$35.00'; `signed` adds '+' to positive amounts. */
export function formatMoney(cents: number, { signed = false } = {}): string {
  const abs = Math.abs(cents);
  const dollars = ((abs - (abs % 100)) / 100).toLocaleString("en-US");
  const text = `$${dollars}.${String(abs % 100).padStart(2, "0")}`;
  if (cents < 0) return `−${text}`;
  return signed && cents > 0 ? `+${text}` : text;
}

/** '2027-02-22' -> 'Feb 22, 2027', read straight from the string so no time zone can shift it. */
export function formatDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** A recorded moment, in UTC: 'Dec 17, 2026, 14:40 UTC'. */
export function formatMoment(at: Date): string {
  return `${new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone: "UTC" }).format(at)} UTC`;
}

/** How a premium line was computed, as the broker reads it. A reversal is −(the charge it takes back); a return premium is −(charged − earned). */
export function formatFormula(calc: Calc, type?: string): string {
  const earned = `${formatMoney(calc.annualPremiumCents)} × ${calc.coveredDays} ÷ ${calc.termDays}`;
  if (calc.chargedCents !== undefined) {
    const charged = formatMoney(calc.chargedCents);
    if (calc.rule === "short_rate") {
      const returned = `${SHORT_RATE.returnPercent}% × (${charged} − ${earned})`;
      return type === "premium_reversal" ? returned : `−${returned}`;
    }
    const returned = calc.rule === "minimum_earned" ? `${charged} − ${SHORT_RATE.minimumEarnedPercent}% × ${charged}` : `${charged} − ${earned}`;
    return type === "premium_reversal" ? returned : `−(${returned})`; // a reinstatement reverses a return premium
  }
  return type === "premium_reversal" ? `−(${earned})` : earned;
}

/** Revenue in whole dollars: $2,500,000. */
export const formatRevenue = (cents: number) => formatMoney(cents).replace(/\.00$/, "");

/** One rating worksheet line: "$2,500,000 ÷ $1,000 × $1.46 × 150% = $5,475.00", and the minimum when it applies. */
export function formatRating(r: ReturnType<typeof rate>): string {
  const revenue = formatRevenue(r.revenueCents);
  const factor = r.factorPercent === 100 ? "" : ` × ${r.factorPercent}%`;
  const rated = `${revenue} ÷ $1,000 × ${formatMoney(r.ratePerThousandCents)}${factor} = ${formatMoney(r.ratedCents)}`;
  return r.ratedCents < r.minimumCents ? `${rated}, minimum ${formatMoney(r.minimumCents)} applies` : rated;
}

/** Stripe's dispute status in the broker's words; an inquiry is the issuer asking before it becomes a dispute. */
export const DISPUTE_LABEL: Record<string, string> = {
  warning_needs_response: "Inquiry, needs response",
  warning_under_review: "Inquiry under review",
  warning_closed: "Inquiry closed",
  needs_response: "Disputed, needs response",
  under_review: "Dispute under review",
  won: "Dispute won",
  lost: "Dispute lost",
};

/** The same for the policyholder, in plain words; nothing for an inquiry that closed. */
export const DISPUTE_WORDS: Record<string, string> = {
  warning_needs_response: "Questioned by your bank",
  warning_under_review: "Questioned by your bank",
  needs_response: "Disputed with your bank",
  under_review: "Disputed with your bank",
  won: "Dispute closed, paid",
  lost: "Taken back by your bank",
};

/** A Stripe test-mode object in the dashboard. Stripe redirects /test/... to the signed-in sandbox (checked 2026-12-18). */
export function stripeDashboardUrl(id: string): string {
  const kind = id.startsWith("cus_") ? "customers" : id.startsWith("re_") ? "refunds" : "payments";
  return `https://dashboard.stripe.com/test/${kind}/${id}`;
}

/** "$2M per occurrence, $4M aggregate" → "$2M/$4M": names a General Liability stretch after a limit change. */
export const shortLimit = (limitLabel: string) => limitLabel.replace(" per occurrence, ", "/").replace(" aggregate", "");
