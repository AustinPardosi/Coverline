// UI-edge formatting. Money stays integer cents until here; dates stay 'YYYY-MM-DD' strings.
import type { Calc } from "@/domain/types";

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

/** How a premium line was computed, as the broker reads it. A return premium is −(charged − earned). */
export function formatFormula(calc: Calc): string {
  const earned = `${formatMoney(calc.annualPremiumCents)} × ${calc.coveredDays} ÷ ${calc.termDays}`;
  return calc.chargedCents === undefined ? earned : `−(${formatMoney(calc.chargedCents)} − ${earned})`;
}
