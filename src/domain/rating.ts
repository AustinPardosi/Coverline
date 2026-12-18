import type { Cents, CoverageCode } from "./types";

export const RATING_VERSION = "RATING_V1";

/** RATING_V1. The annual premium is copied onto each coverage row when it is created. */
export const RATING_V1: Record<CoverageCode, { name: string; annualCents: Cents; limitLabel: string }> = {
  GL: { name: "General Liability", annualCents: 365000, limitLabel: "$1M per occurrence, $2M aggregate" },
  CYBER: { name: "Cyber Liability", annualCents: 182500, limitLabel: "$1M aggregate" },
};

/**
 * General Liability's limit options in RATING_V1. The base is the $1M/$2M rate above; $2M/$4M is priced at
 * 1.5 x it (an increased-limits factor, our product decision: docs/decision-log.md). Both divide evenly by 365.
 */
export const GL_LIMITS = {
  "1M/2M": { limitLabel: RATING_V1.GL.limitLabel, annualCents: RATING_V1.GL.annualCents },
  "2M/4M": { limitLabel: "$2M per occurrence, $4M aggregate", annualCents: 547500 },
} as const satisfies Record<string, { limitLabel: string; annualCents: Cents }>;
export type GlLimit = keyof typeof GL_LIMITS;

/**
 * Short-rate cancellation, when the insured asks to cancel: 90% of the pro-rata return comes back (the insurer keeps
 * 10% of the unused premium), and at least 25% of each coverage's charge stays earned once it has started.
 */
export const SHORT_RATE = { returnPercent: 90, minimumEarnedPercent: 25 } as const;
