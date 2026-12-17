import type { Cents, CoverageCode } from "./types";

export const RATING_VERSION = "RATING_V1";

/** RATING_V1. The annual premium is copied onto each coverage row when it is created. */
export const RATING_V1: Record<CoverageCode, { name: string; annualCents: Cents; limitLabel: string }> = {
  GL: { name: "General Liability", annualCents: 365000, limitLabel: "$1M per occurrence, $2M aggregate" },
  CYBER: { name: "Cyber Liability", annualCents: 182500, limitLabel: "$1M aggregate" },
};
