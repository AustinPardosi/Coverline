import { describe, expect, it } from "vitest";
import { daysBetween, termEnd } from "../dates";
import { InvalidDateError } from "../errors";
import { proRata } from "../money";

describe("days: start counts, end does not", () => {
  it.each([
    ["full term", "2027-01-01", "2028-01-01", 365],
    ["leap term", "2028-01-01", "2029-01-01", 366],
    ["Cyber recorded", "2027-03-01", "2028-01-01", 306],
    ["Cyber corrected", "2027-02-22", "2028-01-01", 313],
    ["same day", "2027-07-01", "2027-07-01", 0],
  ])("%s: %s to %s is %i days", (_, from, to, days) => {
    expect(daysBetween(from, to)).toBe(days);
  });

  it("refuses a date that does not exist", () => {
    expect(() => daysBetween("2027-02-29", "2028-01-01")).toThrow(InvalidDateError);
    expect(() => daysBetween("2027-1-1", "2028-01-01")).toThrow(InvalidDateError);
  });
});

describe("term end: same day next year", () => {
  it("2027-01-01 ends 2028-01-01", () => expect(termEnd("2027-01-01")).toBe("2028-01-01"));
  it("Feb 29 ends on Mar 1", () => expect(termEnd("2028-02-29")).toBe("2029-03-01"));
});

describe("pro-rata: annual x covered days / term days, rounded half up once", () => {
  it.each([
    ["Cyber recorded", 182500, 306, 365, 153000],
    ["Cyber corrected", 182500, 313, 365, 156500],
    ["Cyber corrected later", 182500, 299, 365, 149500],
    ["full term is exactly the annual premium", 365000, 365, 365, 365000],
    ["leap term, 152581.97 rounds up", 182500, 306, 366, 152582],
    ["an exact half rounds up", 1, 183, 366, 1],
    ["just under a half rounds down", 100, 1, 366, 0],
  ])("%s: %i x %i / %i = %i", (_, annual, days, termDays, cents) => {
    expect(proRata(annual, days, termDays)).toBe(cents);
  });

  it("refuses fractional cents or days", () => {
    expect(() => proRata(1825.5, 10, 365)).toThrow();
    expect(() => proRata(182500, 1.5, 365)).toThrow();
  });
});
