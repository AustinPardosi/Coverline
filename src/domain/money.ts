import type { Cents } from "./types";

/** round_half_up(annualCents * days / termDays), in integers only: the one money formula. */
export function proRata(annualCents: Cents, days: number, termDays: number): Cents {
  const n = annualCents * days;
  if (![annualCents, days, termDays].every(Number.isInteger) || annualCents < 0 || days < 0 || termDays <= 0 || !Number.isSafeInteger(n)) {
    throw new Error(`proRata needs non-negative integers, got ${annualCents} x ${days} / ${termDays}`);
  }
  const remainder = n % termDays;
  const quotient = (n - remainder) / termDays; // exact: n - remainder is a multiple of termDays
  return remainder * 2 >= termDays ? quotient + 1 : quotient;
}

