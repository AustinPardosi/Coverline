import { proRata } from "./money";
import type { Cents } from "./types";

/** The broker's commission: one rate for the whole book, like RATING_V1. 1500 basis points = 15%. */
export const COMMISSION_RATE = { bps: 1500, label: "15%" } as const;

/**
 * Commission on the premium one transaction wrote: round_half_up(|premium| x 1500 / 10000), with the premium's sign.
 * A return premium or reversal gives a negative commission (a chargeback). Rounding the size and putting the sign
 * back makes a reversal take back exactly what its charge paid.
 */
export function commissionCents(premiumCents: Cents): Cents {
  const commission = proRata(Math.abs(premiumCents), COMMISSION_RATE.bps, 10_000); // the same integer round-half-up
  return premiumCents < 0 ? 0 - commission : commission; // 0 - 0 is 0, where -0 would print as "−$0.00"
}
