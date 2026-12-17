import { describe, expect, it } from "vitest";
import { formatDate, formatMoney } from "../format";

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
