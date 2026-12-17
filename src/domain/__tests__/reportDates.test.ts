import { describe, expect, it } from "vitest";
import { reportDates } from "../earned";

// The demo book: CVL-2027-… policies from Jan 1, 2027, and a renewal to Jan 1, 2029.
const book = { start: "2027-01-01", end: "2029-01-01" };

describe("where the earned premium report opens", () => {
  it("offers the start of each quarter from the first term to the last term's end", () => {
    expect(reportDates("2027-05-10", book).presets).toEqual([
      "2027-04-01",
      "2027-07-01",
      "2027-10-01",
      "2028-01-01",
      "2028-04-01",
      "2028-07-01",
      "2028-10-01",
      "2029-01-01",
    ]);
  });

  it("opens on today while today is inside the book", () => {
    expect(reportDates("2027-05-10", book).asOf).toBe("2027-05-10");
  });

  it("before every term, opens half-way through the first one instead of on a page of zeros", () => {
    expect(reportDates("2026-12-17", book).asOf).toBe("2027-07-01");
    expect(reportDates("2026-12-17", { start: "2027-03-15", end: "2028-03-15" }).asOf).toBe("2027-10-01");
  });

  it("after every term, opens on the last term's end, when everything is earned", () => {
    expect(reportDates("2030-02-01", book).asOf).toBe("2029-01-01");
  });

  it("opens on today with no dates to offer when there are no policies", () => {
    expect(reportDates("2026-12-17", null)).toEqual({ asOf: "2026-12-17", presets: [] });
  });
});
