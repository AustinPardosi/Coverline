// RATING_V2: annual premium = revenue ÷ $1,000 × rate × limit factor, never below the minimum premium.
// Acme Robotics' $2,500,000 must give the golden $3,650.00, $1,825.00 and $5,475.00 exactly.
import { describe, expect, it } from "vitest";
import { DEMO_REVENUE_CENTS, rate } from "../rating";

describe("rate: the rating worksheet", () => {
  it("Acme's $2,500,000 of revenue gives the golden annual premiums: GL 365000, Cyber 182500, GL at $2M/$4M 547500", () => {
    expect(DEMO_REVENUE_CENTS).toBe(250_000_000);
    expect(rate("GL", DEMO_REVENUE_CENTS)).toEqual({
      code: "GL",
      revenueCents: 250_000_000,
      ratePerThousandCents: 146,
      factorPercent: 100,
      ratedCents: 365000,
      minimumCents: 100000,
      annualCents: 365000,
    });
    expect(rate("CYBER", DEMO_REVENUE_CENTS)).toMatchObject({ ratePerThousandCents: 73, ratedCents: 182500, annualCents: 182500 });
    expect(rate("GL", DEMO_REVENUE_CENTS, "2M/4M")).toMatchObject({ factorPercent: 150, annualCents: 547500 });
  });

  it("scales with revenue: $10,000,000 gives GL 1460000 and Cyber 730000", () => {
    expect(rate("GL", 1_000_000_000).annualCents).toBe(1460000);
    expect(rate("CYBER", 1_000_000_000).annualCents).toBe(730000);
  });

  it("never goes below the minimum premium: $300,000 rates GL at 43800 and Cyber at 21900, so the minimums 100000 and 75000 apply", () => {
    expect(rate("GL", 30_000_000)).toMatchObject({ ratedCents: 43800, annualCents: 100000 });
    expect(rate("CYBER", 30_000_000)).toMatchObject({ ratedCents: 21900, annualCents: 75000 });
  });

  it("rounds once, half up: $250 of revenue rates GL at exactly 36.5 cents, so 37", () => {
    expect(rate("GL", 25_000).ratedCents).toBe(37);
  });

  it("refuses revenue that is not a positive whole number of cents", () => {
    for (const revenue of [0, -100, 1.5]) expect(() => rate("GL", revenue)).toThrow();
  });
});
