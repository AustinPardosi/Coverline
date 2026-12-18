import { daysBetween } from "./dates";
import { proRata } from "./money";
import type { Calc, Cents, CoverageCode, IsoDate, LedgerType, PolicyState } from "./types";

/** The lines that make up a policy's premium (the rest is money moving). */
export const PREMIUM_TYPES = new Set<LedgerType>(["premium_charge", "premium_reversal", "return_premium"]);
const sum = (lines: { amountCents: Cents }[]) => lines.reduce((total, l) => total + l.amountCents, 0);
const clamp = (date: IsoDate, from: IsoDate, to: IsoDate) => (date < from ? from : date > to ? to : date);

export interface EarnedLine {
  coverageId: string;
  code: CoverageCode;
  premiumCents: Cents; // its charge, less any return premium
  earnedCents: Cents; // proRata(annual, days used by asOf, termDays), as calc shows, plus shortRateKeptCents
  shortRateKeptCents: Cents; // what a short-rate cancellation kept beyond pro-rata: earned on the cancel date
  calc: Calc;
}

/**
 * Policy premium, earned and unearned as of a date (the start of that day, like a cancel date).
 * The policy premium comes from the ledger: every charge, reversal and return premium. Earned is the same pro-rata
 * formula over the days each live coverage has run; a cancelled coverage stops earning where its return
 * premium's used days stop, and earns what a short-rate cancellation kept on the cancel date. So unearned as of D is exactly what a pro-rata cancellation on D would return, and
 * once every coverage has ended, earned equals the policy premium to the cent.
 */
export function earnedPremium(s: Pick<PolicyState, "policy" | "coverages" | "entries">, asOf: IsoDate) {
  daysBetween(asOf, asOf); // refuses a malformed date
  const { termDays } = s.policy;
  const lines: EarnedLine[] = s.coverages.map((coverage) => {
    const own = s.entries.filter((e) => e.coverageId === coverage.id && PREMIUM_TYPES.has(e.type));
    const returned = own.find((e) => e.type === "return_premium");
    const stops = returned?.calc?.to ?? coverage.endDate;
    const to = clamp(asOf, coverage.effectiveDate, stops);
    const coveredDays = daysBetween(coverage.effectiveDate, to);
    // Pro-rata returns leave nothing over: charged - returned is exactly the pro-rata earned amount.
    const shortRateKeptCents =
      returned?.calc?.chargedCents !== undefined && asOf >= returned.effectiveDate
        ? returned.calc.chargedCents + returned.amountCents - proRata(coverage.annualPremiumCents, returned.calc.coveredDays, termDays)
        : 0;
    return {
      coverageId: coverage.id,
      code: coverage.code,
      premiumCents: sum(own),
      earnedCents: proRata(coverage.annualPremiumCents, coveredDays, termDays) + shortRateKeptCents,
      shortRateKeptCents,
      calc: { annualPremiumCents: coverage.annualPremiumCents, coveredDays, termDays, from: coverage.effectiveDate, to },
    };
  });
  const premiumCents = sum(s.entries.filter((e) => PREMIUM_TYPES.has(e.type))); // a replaced coverage nets to 0
  const earnedCents = sum(lines.map((l) => ({ amountCents: l.earnedCents })));
  return { asOf, premiumCents, earnedCents, unearnedCents: premiumCents - earnedCents, lines };
}

const QUARTER_STARTS = ["01", "04", "07", "10"];

/**
 * Where the earned premium report opens, and the dates offered beside its picker: the start of each quarter after the
 * first term starts, up to the last term's end (at most 8). It opens on today while today is inside the book. Before
 * every term it opens half-way through the first one (the first quarter start 6 months in or later), because today
 * would show nothing earned; after every term, on the last term's end, when everything is earned.
 */
export function reportDates(today: IsoDate, book: { start: IsoDate; end: IsoDate } | null): { asOf: IsoDate; presets: IsoDate[] } {
  if (!book) return { asOf: today, presets: [] };
  const presets: IsoDate[] = [];
  for (let year = Number(book.start.slice(0, 4)); year <= Number(book.end.slice(0, 4)); year++) {
    for (const month of QUARTER_STARTS) {
      const date = `${year}-${month}-01`;
      if (date > book.start && date <= book.end) presets.push(date);
    }
  }
  const [year, month] = [Number(book.start.slice(0, 4)), Number(book.start.slice(5, 7)) + 6];
  const halfWay = `${month > 12 ? year + 1 : year}-${String(((month - 1) % 12) + 1).padStart(2, "0")}-01`;
  const asOf = today < book.start ? (presets.find((date) => date >= halfWay) ?? book.end) : today > book.end ? book.end : today;
  return { asOf, presets: presets.slice(0, 8) };
}
