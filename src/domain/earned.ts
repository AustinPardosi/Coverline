import { daysBetween } from "./dates";
import { proRata } from "./money";
import type { Calc, Cents, CoverageCode, IsoDate, PolicyState } from "./types";

const PREMIUM = new Set(["premium_charge", "premium_reversal", "return_premium"]);
const sum = (lines: { amountCents: Cents }[]) => lines.reduce((total, l) => total + l.amountCents, 0);
const clamp = (date: IsoDate, from: IsoDate, to: IsoDate) => (date < from ? from : date > to ? to : date);

export interface EarnedLine {
  coverageId: string;
  code: CoverageCode;
  premiumCents: Cents; // its charge, less any return premium
  earnedCents: Cents; // proRata(annual, days used by asOf, termDays), as calc shows
  calc: Calc;
}

/**
 * Policy premium, earned and unearned as of a date (the start of that day, like a cancel date).
 * The policy premium comes from the ledger: every charge, reversal and return premium. Earned is the same pro-rata
 * formula over the days each live coverage has run; a cancelled coverage stops earning where its return
 * premium's used days stop. So unearned as of D is exactly what a cancellation on D would return, and
 * once every coverage has ended, earned equals the policy premium to the cent.
 */
export function earnedPremium(s: Pick<PolicyState, "policy" | "coverages" | "entries">, asOf: IsoDate) {
  daysBetween(asOf, asOf); // refuses a malformed date
  const { termDays } = s.policy;
  const lines: EarnedLine[] = s.coverages.map((coverage) => {
    const own = s.entries.filter((e) => e.coverageId === coverage.id && PREMIUM.has(e.type));
    const stops = own.find((e) => e.type === "return_premium")?.calc?.to ?? coverage.endDate;
    const to = clamp(asOf, coverage.effectiveDate, stops);
    const coveredDays = daysBetween(coverage.effectiveDate, to);
    return {
      coverageId: coverage.id,
      code: coverage.code,
      premiumCents: sum(own),
      earnedCents: proRata(coverage.annualPremiumCents, coveredDays, termDays),
      calc: { annualPremiumCents: coverage.annualPremiumCents, coveredDays, termDays, from: coverage.effectiveDate, to },
    };
  });
  const premiumCents = sum(s.entries.filter((e) => PREMIUM.has(e.type))); // a replaced coverage nets to 0
  const earnedCents = sum(lines.map((l) => ({ amountCents: l.earnedCents })));
  return { asOf, premiumCents, earnedCents, unearnedCents: premiumCents - earnedCents, lines };
}
