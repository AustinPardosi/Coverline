import { describe, expect, it } from "vitest";
import { rate } from "@/domain/rating";
import { formatDate, formatFormula, formatMoney, formatRating, stripeDashboardUrl } from "../format";

describe("formatMoney: integer cents to dollars, at the UI edge", () => {
  it.each([
    [365000, {}, "$3,650.00"],
    [0, {}, "$0.00"],
    [5, {}, "$0.05"],
    [123456789, {}, "$1,234,567.89"],
    [-3500, {}, "−$35.00"],
    [3500, { signed: true }, "+$35.00"],
    [-153000, { signed: true }, "−$1,530.00"],
  ])("%i %o -> %s", (cents, options, text) => {
    expect(formatMoney(cents, options)).toBe(text);
  });
});

describe("formatDate: from the string, no time zone shift", () => {
  it("2027-02-22 reads Feb 22, 2027", () => expect(formatDate("2027-02-22")).toBe("Feb 22, 2027"));
});

describe("formatFormula: how a premium line was computed", () => {
  it("a charge is annual × covered days ÷ term days", () => {
    expect(formatFormula({ annualPremiumCents: 182500, coveredDays: 306, termDays: 365, from: "2027-03-01", to: "2028-01-01" })).toBe("$1,825.00 × 306 ÷ 365");
  });

  it("a reversal is minus the charge it takes back, wherever it is shown (preview and trace)", () => {
    expect(formatFormula({ annualPremiumCents: 182500, coveredDays: 306, termDays: 365, from: "2027-03-01", to: "2028-01-01" }, "premium_reversal")).toBe("−($1,825.00 × 306 ÷ 365)");
    expect(formatFormula({ annualPremiumCents: 182500, coveredDays: 306, termDays: 365, from: "2027-03-01", to: "2028-01-01" }, "premium_charge")).toBe("$1,825.00 × 306 ÷ 365");
  });

  it("a return premium is minus (charged − earned)", () => {
    expect(formatFormula({ annualPremiumCents: 365000, coveredDays: 181, termDays: 365, from: "2027-01-01", to: "2027-07-01", chargedCents: 365000 })).toBe(
      "−($3,650.00 − $3,650.00 × 181 ÷ 365)",
    );
  });

  it("a short-rate return premium is minus 90% of (charged − earned); at the minimum it keeps 25% of the charge", () => {
    const calc = { annualPremiumCents: 365000, coveredDays: 181, termDays: 365, from: "2027-01-01", to: "2027-07-01", chargedCents: 365000 };
    expect(formatFormula({ ...calc, rule: "short_rate" }, "return_premium")).toBe("−90% × ($3,650.00 − $3,650.00 × 181 ÷ 365)");
    expect(formatFormula({ ...calc, coveredDays: 31, rule: "minimum_earned" }, "return_premium")).toBe("−($3,650.00 − 25% × $3,650.00)");
    expect(formatFormula({ ...calc, rule: "short_rate" }, "premium_reversal")).toBe("90% × ($3,650.00 − $3,650.00 × 181 ÷ 365)"); // reinstated
  });
});

describe("stripeDashboardUrl: test-mode links that open in the signed-in sandbox", () => {
  it.each([
    ["pi_3UnjNRCeOvfe9nkU1B92FiYz", "https://dashboard.stripe.com/test/payments/pi_3UnjNRCeOvfe9nkU1B92FiYz"],
    ["re_3UniumCeOvfe9nkU1TGRYSqI", "https://dashboard.stripe.com/test/refunds/re_3UniumCeOvfe9nkU1TGRYSqI"],
    ["cus_VpO96DL9od3hgJ", "https://dashboard.stripe.com/test/customers/cus_VpO96DL9od3hgJ"],
  ])("%s", (id, url) => {
    expect(stripeDashboardUrl(id)).toBe(url);
  });
});

describe("formatRating: the rating worksheet line, revenue to annual premium", () => {
  it("revenue ÷ $1,000 × the rate", () => {
    expect(formatRating(rate("GL", 250_000_000))).toBe("$2,500,000 ÷ $1,000 × $1.46 = $3,650.00");
    expect(formatRating(rate("CYBER", 250_000_000))).toBe("$2,500,000 ÷ $1,000 × $0.73 = $1,825.00");
  });

  it("the $2M/$4M limits add their factor", () => {
    expect(formatRating(rate("GL", 250_000_000, "2M/4M"))).toBe("$2,500,000 ÷ $1,000 × $1.46 × 150% = $5,475.00");
  });

  it("says when the minimum premium applies", () => {
    expect(formatRating(rate("GL", 30_000_000))).toBe("$300,000 ÷ $1,000 × $1.46 = $438.00, minimum $1,000.00 applies");
  });

  it("keeps revenue cents when there are any", () => {
    expect(formatRating(rate("GL", 25_050))).toBe("$250.50 ÷ $1,000 × $1.46 = $0.37, minimum $1,000.00 applies");
  });
});
