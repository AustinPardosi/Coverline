import { proRata } from "./money";
import type { Cents, CoverageCode } from "./types";

export const RATING_VERSION = "RATING_V2";

/**
 * RATING_V2: each coverage is rated on the insured's annual revenue, its exposure. The annual premium is
 * revenue ÷ $1,000 × the rate × the limit factor, rounded once half up, never below the minimum premium, and it is
 * copied onto each coverage row when the row is created. (RATING_V1 was a flat $3,650.00 and $1,825.00: the same
 * premiums RATING_V2 gives Acme Robotics' $2,500,000, so rows rated either way agree.)
 */
export const RATING: Record<CoverageCode, { name: string; limitLabel: string; ratePerThousandCents: Cents; minimumCents: Cents }> = {
  GL: { name: "General Liability", limitLabel: "$1M per occurrence, $2M aggregate", ratePerThousandCents: 146, minimumCents: 100000 },
  CYBER: { name: "Cyber Liability", limitLabel: "$1M aggregate", ratePerThousandCents: 73, minimumCents: 75000 },
};

/** General Liability's limit options. $2M/$4M is priced at 1.5 x the base rate: an increased-limits factor (docs/decision-log.md). */
export const GL_LIMITS = {
  "1M/2M": { limitLabel: RATING.GL.limitLabel, factorPercent: 100 },
  "2M/4M": { limitLabel: "$2M per occurrence, $4M aggregate", factorPercent: 150 },
} as const satisfies Record<string, { limitLabel: string; factorPercent: number }>;
export type GlLimit = keyof typeof GL_LIMITS;

/** The demo insured's revenue: $2,500,000 rates GL at $3,650.00 and Cyber at $1,825.00, the golden numbers. */
export const DEMO_REVENUE_CENTS = 250_000_000;

/** The limit option a GL row was rated at, from its label. */
export const glLimitOf = (limitLabel: string): GlLimit => (Object.keys(GL_LIMITS) as GlLimit[]).find((k) => GL_LIMITS[k].limitLabel === limitLabel) ?? "1M/2M";

/** The rating worksheet: every step from revenue to the annual premium, so the preview, the PDF and the trace can show it. */
export function rate(code: CoverageCode, revenueCents: Cents, limit: GlLimit = "1M/2M") {
  if (!Number.isSafeInteger(revenueCents) || revenueCents <= 0) throw new Error(`Revenue must be a positive whole number of cents, got ${revenueCents}`);
  const { ratePerThousandCents, minimumCents } = RATING[code];
  const factorPercent: number = code === "GL" ? GL_LIMITS[limit].factorPercent : 100;
  // revenue in cents ÷ 100,000 = thousands of dollars; × the rate in cents; × the factor ÷ 100. One rounding, half up.
  const ratedCents = proRata(revenueCents, ratePerThousandCents * factorPercent, 100_000 * 100);
  return { code, revenueCents, ratePerThousandCents, factorPercent, ratedCents, minimumCents, annualCents: Math.max(ratedCents, minimumCents) };
}

/**
 * Short-rate cancellation, when the insured asks to cancel: 90% of the pro-rata return comes back (the insurer keeps
 * 10% of the unused premium), and at least 25% of each coverage's charge stays earned once it has started.
 */
export const SHORT_RATE = { returnPercent: 90, minimumEarnedPercent: 25 } as const;
