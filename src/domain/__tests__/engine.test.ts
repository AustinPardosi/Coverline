// Golden numbers: CLAUDE.md "Golden numbers" and SPEC "Testing". Policy CVL-2027-000001,
// term 2027-01-01 to 2028-01-01 (365 days). Amounts in cents.
import { describe, expect, it } from "vitest";
import { buildStatement, payableNowCents, planAddCoverage, planCancellation, planCorrection, planIssue, planLimitChange, planRefundAllocation, planReinstatement, planRemoveCoverage, planRenewal, refundableCreditCents } from "../engine";
import { earnedPremium } from "../earned";
import { InvalidCoverageError, InvalidDateError, PendingPaymentError, PolicyNotActiveError, PolicyNotCancelledError, SameDateError } from "../errors";
import { proRata } from "../money";
import { DEMO_REVENUE_CENTS } from "../rating";
import type { Cents, CoverageCode, PaymentStatus, Plan, PolicyState, RefundStatus } from "../types";

/** An in-memory policy that posts plans the way the services will: test scaffolding, not engine code. */
class Book {
  state: PolicyState;
  private seq = { line: 0, coverage: 0, payment: 0, refund: 0 };

  constructor(termStart = "2027-01-01", includeCyber = false) {
    const plan = planIssue({ termStart, includeCyber, annualRevenueCents: DEMO_REVENUE_CENTS });
    this.state = {
      policy: { id: "policy-1", status: "active", termStart, termEnd: plan.termEnd, termDays: plan.termDays, annualRevenueCents: DEMO_REVENUE_CENTS },
      coverages: [],
      entries: [],
      payments: [],
      refunds: [],
    };
    this.post(plan);
  }

  get balance(): Cents {
    return this.state.entries.reduce((sum, e) => sum + e.amountCents, 0);
  }

  coverage(code: CoverageCode) {
    return this.state.coverages.find((c) => c.code === code)!;
  }

  post(plan: Plan) {
    const ids = new Map<string, string>();
    for (const { ref, ...coverage } of plan.newCoverages) {
      const id = `coverage-${++this.seq.coverage}`;
      ids.set(ref, id);
      this.state.coverages.push({ id, ...coverage });
    }
    this.state.coverages = this.state.coverages.filter((c) => !plan.supersedeCoverageIds.includes(c.id));
    for (const { coverageRef, ...line } of plan.entries) {
      this.line({ ...line, coverageId: ids.get(coverageRef) ?? coverageRef });
    }
    return plan;
  }

  pay(status: PaymentStatus = "succeeded", amountCents = this.balance) {
    const id = `payment-${++this.seq.payment}`;
    const displayId = `PAY-${String(this.seq.payment).padStart(6, "0")}`;
    this.state.payments.push({ id, displayId, amountCents, status });
    if (status === "succeeded") this.line({ type: "payment", amountCents: -amountCents, effectiveDate: "2027-01-01", paymentId: id, description: `Payment ${displayId}` });
    return id;
  }

  refund(amountCents: Cents, status: RefundStatus, paymentId = this.state.payments.find((p) => p.status === "succeeded")!.id) {
    const id = `refund-${++this.seq.refund}`;
    this.state.refunds.push({ id, paymentId, amountCents, status });
    if (status === "succeeded") this.line({ type: "refund", amountCents, effectiveDate: "2027-01-01", refundId: id, description: `Refund ${id}` });
    return id;
  }

  private line(line: Omit<PolicyState["entries"][number], "id" | "displayId">) {
    const displayId = `L-${String(++this.seq.line).padStart(6, "0")}`;
    this.state.entries.push({ id: displayId, displayId, ...line });
  }
}

/** GL issued Jan 1 and paid, Cyber added from Mar 1 and paid: the test scenario's starting point. */
function scenario() {
  const book = new Book();
  book.pay();
  book.post(planAddCoverage(book.state, { code: "CYBER", effectiveDate: "2027-03-01" }));
  book.pay();
  return book;
}

describe("planIssue (T1)", () => {
  it("charges GL for the full term: exactly the annual premium", () => {
    const plan = planIssue({ termStart: "2027-01-01", includeCyber: false, annualRevenueCents: DEMO_REVENUE_CENTS });

    expect(plan).toMatchObject({ termEnd: "2028-01-01", termDays: 365, netCents: 365000, supersedeCoverageIds: [] });
    expect(plan.newCoverages).toEqual([
      {
        ref: "new:GL",
        code: "GL",
        limitLabel: "$1M per occurrence, $2M aggregate",
        annualPremiumCents: 365000,
        ratingVersion: "RATING_V2",
        effectiveDate: "2027-01-01",
        endDate: "2028-01-01",
      },
    ]);
    expect(plan.entries).toEqual([
      {
        type: "premium_charge",
        amountCents: 365000,
        effectiveDate: "2027-01-01",
        coverageRef: "new:GL",
        calc: { annualPremiumCents: 365000, coveredDays: 365, termDays: 365, from: "2027-01-01", to: "2028-01-01" },
        description: "General Liability premium, Jan 1 2027 to Jan 1 2028 (365 days)",
      },
    ]);
  });

  it("adds Cyber from day one when asked", () => {
    const plan = planIssue({ termStart: "2027-01-01", includeCyber: true, annualRevenueCents: DEMO_REVENUE_CENTS });
    expect(plan.entries.map((e) => [e.coverageRef, e.amountCents])).toEqual([
      ["new:GL", 365000],
      ["new:CYBER", 182500],
    ]);
    expect(plan.newCoverages[1]).toMatchObject({ code: "CYBER", limitLabel: "$1M aggregate", annualPremiumCents: 182500 });
    expect(plan.netCents).toBe(547500);
  });

  it("a leap term has 366 days and still charges exactly the annual premium", () => {
    const plan = planIssue({ termStart: "2028-01-01", includeCyber: false, annualRevenueCents: DEMO_REVENUE_CENTS });
    expect(plan).toMatchObject({ termEnd: "2029-01-01", termDays: 366, netCents: 365000 });
  });
});

describe("planAddCoverage (T2)", () => {
  it("charges Cyber from Mar 1: 306 days, 153000", () => {
    const book = new Book();
    book.pay();
    const plan = planAddCoverage(book.state, { code: "CYBER", effectiveDate: "2027-03-01" });

    expect(plan.netCents).toBe(153000);
    expect(plan.entries).toEqual([
      {
        type: "premium_charge",
        amountCents: 153000,
        effectiveDate: "2027-03-01",
        coverageRef: "new:CYBER",
        calc: { annualPremiumCents: 182500, coveredDays: 306, termDays: 365, from: "2027-03-01", to: "2028-01-01" },
        description: "Cyber Liability premium, Mar 1 2027 to Jan 1 2028 (306 days)",
      },
    ]);
    expect(plan.newCoverages).toMatchObject([{ code: "CYBER", effectiveDate: "2027-03-01", endDate: "2028-01-01" }]);
    expect(plan.supersedeCoverageIds).toEqual([]);
  });

  it("refuses a coverage that is already live", () => {
    const book = scenario();
    expect(() => planAddCoverage(book.state, { code: "CYBER", effectiveDate: "2027-04-01" })).toThrow(InvalidCoverageError);
    expect(() => planAddCoverage(book.state, { code: "GL", effectiveDate: "2027-04-01" })).toThrow(InvalidCoverageError);
  });

  it.each(["2026-12-31", "2028-01-01"])("refuses %s, outside the term", (effectiveDate) => {
    expect(() => planAddCoverage(new Book().state, { code: "CYBER", effectiveDate })).toThrow(InvalidDateError);
  });

  it("refuses a cancelled policy", () => {
    const book = new Book();
    book.state.policy.status = "cancelled";
    expect(() => planAddCoverage(book.state, { code: "CYBER", effectiveDate: "2027-03-01" })).toThrow(PolicyNotActiveError);
  });
});

describe("planCorrection (T3)", () => {
  const correct = (book: Book, newEffectiveDate: string) =>
    planCorrection(book.state, { coverageId: book.coverage("CYBER").id, newEffectiveDate });

  it("Cyber Mar 1 -> Feb 22: reverses 153000, charges 156500 for 313 days, net +3500", () => {
    const book = scenario();
    const cyber = book.coverage("CYBER");
    const plan = correct(book, "2027-02-22");

    expect(plan.entries).toEqual([
      {
        type: "premium_reversal",
        amountCents: -153000,
        effectiveDate: "2027-03-01",
        coverageRef: cyber.id,
        reversesEntryId: "L-000003",
        calc: { annualPremiumCents: 182500, coveredDays: 306, termDays: 365, from: "2027-03-01", to: "2028-01-01" },
        description: "Reversal of L-000003: Cyber Liability premium, Mar 1 2027 to Jan 1 2028 (306 days)",
      },
      {
        type: "premium_charge",
        amountCents: 156500,
        effectiveDate: "2027-02-22",
        coverageRef: "new:CYBER",
        calc: { annualPremiumCents: 182500, coveredDays: 313, termDays: 365, from: "2027-02-22", to: "2028-01-01" },
        description: "Cyber Liability premium, Feb 22 2027 to Jan 1 2028 (313 days)",
      },
    ]);
    expect(plan.netCents).toBe(3500);
    expect(plan.supersedeCoverageIds).toEqual([cyber.id]);
    expect(plan.newCoverages).toMatchObject([{ code: "CYBER", annualPremiumCents: 182500, effectiveDate: "2027-02-22", endDate: "2028-01-01" }]);
  });

  it("Cyber Mar 1 -> Mar 8: 299 days, charge 149500, net -3500 (a credit)", () => {
    const plan = correct(scenario(), "2027-03-08");
    expect(plan.entries.map((e) => e.amountCents)).toEqual([-153000, 149500]);
    expect(plan.netCents).toBe(-3500);
  });

  it("a second correction reverses the first correction's charge: Feb 22 -> Feb 15, lines -156500, +160000, net +3500", () => {
    const book = scenario();
    book.post(correct(book, "2027-02-22"));
    const plan = correct(book, "2027-02-15");

    expect(plan.entries.map((e) => [e.type, e.amountCents, e.reversesEntryId])).toEqual([
      ["premium_reversal", -156500, "L-000006"],
      ["premium_charge", 160000, undefined],
    ]);
    expect(plan.netCents).toBe(3500);
  });

  it("refuses the date the coverage already has", () => {
    expect(() => correct(scenario(), "2027-03-01")).toThrow(SameDateError);
  });

  it.each(["2026-12-31", "2028-01-01"])("refuses %s, outside the term", (date) => {
    expect(() => correct(scenario(), date)).toThrow(InvalidDateError);
  });

  it("refuses a cancelled policy", () => {
    const book = scenario();
    book.state.policy.status = "cancelled";
    expect(() => correct(book, "2027-02-22")).toThrow(PolicyNotActiveError);
  });

  it("refuses GL, which always starts on the term start, and a coverage that is not live", () => {
    const book = scenario();
    expect(() => planCorrection(book.state, { coverageId: book.coverage("GL").id, newEffectiveDate: "2027-02-01" })).toThrow(InvalidCoverageError);
    expect(() => planCorrection(book.state, { coverageId: "superseded-or-unknown", newEffectiveDate: "2027-02-22" })).toThrow(InvalidCoverageError);
  });
});

describe("planLimitChange: General Liability's limits from a date ($2M/$4M = 547500 a year, 1.5 x)", () => {
  const gl = (book: Book) =>
    book.state.coverages
      .filter((c) => c.code === "GL")
      .map((c) => [c.limitLabel, c.effectiveDate, c.endDate])
      .sort((a, b) => a[1].localeCompare(b[1]));

  it("to $2M/$4M from Jul 1: reverses 365000, re-bills $1M for 181 days (181000) and $2M for 184 days (276000), net +92000", () => {
    const book = new Book();
    const old = book.coverage("GL");
    const plan = planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2027-07-01" });

    expect(plan.entries.map((e) => [e.type, e.amountCents])).toEqual([
      ["premium_reversal", -365000],
      ["premium_charge", 181000],
      ["premium_charge", 276000],
    ]);
    expect(plan.netCents).toBe(92000);
    expect(plan.supersedeCoverageIds).toEqual([old.id]);
    expect(plan.entries[0]).toMatchObject({ coverageRef: old.id, reversesEntryId: "L-000001" });
    expect(plan.entries[1].calc).toEqual({ annualPremiumCents: 365000, coveredDays: 181, termDays: 365, from: "2027-01-01", to: "2027-07-01" });
    expect(plan.entries[2].calc).toEqual({ annualPremiumCents: 547500, coveredDays: 184, termDays: 365, from: "2027-07-01", to: "2028-01-01" });
    expect(plan.entries[2].description).toBe("General Liability premium, $2M per occurrence, $4M aggregate, Jul 1 2027 to Jan 1 2028 (184 days)");
    book.post(plan);
    expect(gl(book)).toEqual([
      ["$1M per occurrence, $2M aggregate", "2027-01-01", "2027-07-01"],
      ["$2M per occurrence, $4M aggregate", "2027-07-01", "2028-01-01"],
    ]);
  });

  it("from the term start there is nothing to split: reverse 365000, charge 547500, net +182500", () => {
    const plan = planLimitChange(new Book().state, { limit: "2M/4M", effectiveDate: "2027-01-01" });
    expect(plan.entries.map((e) => e.amountCents)).toEqual([-365000, 547500]);
    expect(plan.netCents).toBe(182500);
    const book = new Book();
    book.post(planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2027-07-01" }));
    expect(() => planAddCoverage(book.state, { code: "GL", effectiveDate: "2027-09-01" })).toThrow(
      new InvalidCoverageError("General Liability is already on this policy."), // its $1M stretch ends Jul 1, but GL runs to the term end
    );
  });

  it("a later change splits only the stretch it lands in; an earlier one keeps the later change on its own date", () => {
    const book = new Book();
    book.post(planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2027-07-01" }));

    const back = book.post(planLimitChange(book.state, { limit: "1M/2M", effectiveDate: "2027-10-01" }));
    expect(back.entries.map((e) => e.amountCents)).toEqual([-276000, 138000, 92000]); // $2M Jul 1-Oct 1 (92 days), $1M Oct 1-Jan 1 (92 days)
    expect(back.netCents).toBe(-46000);

    const earlier = book.post(planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2027-03-01" }));
    expect(earlier.entries.map((e) => e.amountCents)).toEqual([-181000, 59000, 183000]); // $1M Jan 1-Mar 1 (59 days), $2M Mar 1-Jul 1 (122 days)
    expect(earlier.netCents).toBe(61000);
    expect(gl(book)).toEqual([
      ["$1M per occurrence, $2M aggregate", "2027-01-01", "2027-03-01"],
      ["$2M per occurrence, $4M aggregate", "2027-03-01", "2027-07-01"],
      ["$2M per occurrence, $4M aggregate", "2027-07-01", "2027-10-01"],
      ["$1M per occurrence, $2M aggregate", "2027-10-01", "2028-01-01"],
    ]);
  });

  it("a leap term divides by 366 and rounds each stretch once: 181503 + 275246 - 365000 = +91749", () => {
    const plan = planLimitChange(new Book("2028-01-01").state, { limit: "2M/4M", effectiveDate: "2028-07-01" });
    expect(plan.entries.map((e) => e.amountCents)).toEqual([-365000, 181503, 275246]);
    expect(plan.netCents).toBe(91749);
  });

  it("cancel Oct 1 after $2M from Jul 1, all paid: the finished $1M stretch returns nothing, $2M -138000, Cyber -46000, refund 184000", () => {
    const book = scenario();
    book.post(planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2027-07-01" }));
    book.pay();

    const plan = planCancellation(book.state, { cancelDate: "2027-10-01" });
    expect(plan.entries.map((e) => [e.description.split(" return")[0], e.amountCents])).toEqual([
      ["Cyber Liability", -46000],
      ["General Liability", -138000],
    ]);
    expect(plan.refundCents).toBe(184000);
    expect(earnedPremium(book.state, "2027-10-01").unearnedCents).toBe(184000);
  });

  it("a cancellation dated before the change returns the $2M stretch in full: GL earns 59000 by Mar 1, as without the change", () => {
    const book = new Book();
    book.post(planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2027-07-01" }));
    book.pay();

    const plan = planCancellation(book.state, { cancelDate: "2027-03-01" });
    expect(plan.entries.map((e) => e.amountCents)).toEqual([-122000, -276000]);
    expect(181000 + 276000 + plan.netCents).toBe(proRata(365000, 59, 365));
  });

  it("refuses the limit General Liability already has that day, a date outside the term, an unknown limit and a cancelled policy", () => {
    const book = new Book();
    expect(() => planLimitChange(book.state, { limit: "1M/2M", effectiveDate: "2027-07-01" })).toThrow(
      new InvalidCoverageError("General Liability already has $1M per occurrence, $2M aggregate on Jul 1 2027."),
    );
    expect(() => planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2028-01-01" })).toThrow(InvalidDateError);
    expect(() => planLimitChange(book.state, { limit: "5M/10M" as never, effectiveDate: "2027-07-01" })).toThrow(InvalidCoverageError);
    book.state.policy.status = "cancelled";
    expect(() => planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2027-07-01" })).toThrow(PolicyNotActiveError);
  });
});

describe("planRemoveCoverage: the Cyber add-on taken off from a date", () => {
  const cyber = (book: Book) => book.state.coverages.filter((c) => c.code === "CYBER").map((c) => [c.effectiveDate, c.endDate]);

  it("from Jul 1: reverses 153000 and re-bills Mar 1 to Jul 1 (122 days, 61000), net -92000, as a cancellation would return", () => {
    const book = scenario();
    const old = book.coverage("CYBER");
    const plan = planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: "2027-07-01" });

    expect(plan.entries.map((e) => [e.type, e.amountCents])).toEqual([
      ["premium_reversal", -153000],
      ["premium_charge", 61000],
    ]);
    expect(plan.netCents).toBe(-92000);
    expect(plan.supersedeCoverageIds).toEqual([old.id]);
    expect(plan.entries[0]).toMatchObject({ coverageRef: old.id, reversesEntryId: "L-000003" });
    expect(plan.entries[1].calc).toEqual({ annualPremiumCents: 182500, coveredDays: 122, termDays: 365, from: "2027-03-01", to: "2027-07-01" });
    expect(plan.entries[1].description).toBe("Cyber Liability premium, Mar 1 2027 to Jul 1 2027 (122 days)");
    book.post(plan);
    expect(cyber(book)).toEqual([["2027-03-01", "2027-07-01"]]);
  });

  it("on or before its start takes the whole charge back and leaves no Cyber, so it can be added again", () => {
    for (const date of ["2027-03-01", "2027-02-01"]) {
      const book = scenario();
      const plan = book.post(planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: date }));
      expect(plan.entries.map((e) => e.amountCents)).toEqual([-153000]);
      expect(plan.newCoverages).toEqual([]);
      expect(cyber(book)).toEqual([]);
      expect(planAddCoverage(book.state, { code: "CYBER", effectiveDate: "2027-04-01" }).netCents).toBe(137500);
    }
  });

  it("cancel Jul 1 after removing Cyber from Jul 1, credit not refunded: Cyber returns nothing, GL -184000, refund 276000 as without the removal", () => {
    const book = scenario();
    book.post(planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: "2027-07-01" }));

    const plan = planCancellation(book.state, { cancelDate: "2027-07-01" });
    expect(plan.entries.map((e) => [e.description.split(" return")[0], e.amountCents])).toEqual([["General Liability", -184000]]);
    expect(plan.refundCents).toBe(276000);
  });

  it("a removed Cyber can still have its start corrected: Mar 1 to Feb 22 re-bills 129 days to Jul 1, net +3500; not to its end or after", () => {
    const book = scenario();
    book.post(planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: "2027-07-01" }));
    const removed = book.coverage("CYBER");

    const plan = planCorrection(book.state, { coverageId: removed.id, newEffectiveDate: "2027-02-22" });
    expect(plan.entries.map((e) => e.amountCents)).toEqual([-61000, 64500]);
    expect(plan.netCents).toBe(3500);
    expect(() => planCorrection(book.state, { coverageId: removed.id, newEffectiveDate: "2027-07-01" })).toThrow(
      new InvalidDateError("Cyber Liability ends on Jul 1 2027, so it must start before that."),
    );
  });

  it("refuses General Liability, a policy without Cyber, a date outside the term, a date on or after Cyber's end, and a cancelled policy", () => {
    const book = scenario();
    expect(() => planRemoveCoverage(book.state, { code: "GL", effectiveDate: "2027-07-01" })).toThrow(
      new InvalidCoverageError("General Liability is the policy's base coverage: cancel the policy instead."),
    );
    expect(() => planRemoveCoverage(new Book().state, { code: "CYBER", effectiveDate: "2027-07-01" })).toThrow(
      new InvalidCoverageError("Cyber Liability is not on this policy."),
    );
    expect(() => planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: "2028-01-01" })).toThrow(InvalidDateError);
    book.post(planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: "2027-07-01" }));
    expect(() => planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: "2027-08-01" })).toThrow(
      new InvalidDateError("Cyber Liability already ends on Jul 1 2027."),
    );
    expect(() => planAddCoverage(book.state, { code: "CYBER", effectiveDate: "2027-09-01" })).toThrow(
      new InvalidCoverageError("Cyber Liability was removed from Jul 1 2027; adding it back in the same term is not supported."),
    );
    book.state.policy.status = "cancelled";
    expect(() => planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: "2027-05-01" })).toThrow(PolicyNotActiveError);
  });
});

describe("planRenewal: the next 12-month term, with the coverages in force on the last day, at today's rates", () => {
  const lines = (plan: Plan) => plan.entries.map((e) => [e.description, e.amountCents]);

  it("the scenario renews into Jan 1 2028 to Jan 1 2029, a 366-day term: GL 365000 and Cyber 182500 for the whole year, 547500", () => {
    const plan = planRenewal(scenario().state);

    expect(plan).toMatchObject({ termStart: "2028-01-01", termEnd: "2029-01-01", termDays: 366, netCents: 547500, supersedeCoverageIds: [] });
    expect(lines(plan)).toEqual([
      ["General Liability premium, Jan 1 2028 to Jan 1 2029 (366 days)", 365000],
      ["Cyber Liability premium, Jan 1 2028 to Jan 1 2029 (366 days)", 182500],
    ]);
    expect(plan.entries[0].calc).toEqual({ annualPremiumCents: 365000, coveredDays: 366, termDays: 366, from: "2028-01-01", to: "2029-01-01" });
    expect(plan.newCoverages.map((c) => [c.code, c.limitLabel, c.effectiveDate, c.endDate])).toEqual([
      ["GL", "$1M per occurrence, $2M aggregate", "2028-01-01", "2029-01-01"],
      ["CYBER", "$1M aggregate", "2028-01-01", "2029-01-01"],
    ]);
  });

  it("GL renews at the limits in force on the last day: $2M/$4M from Jul 1 renews at 547500, 730000 with Cyber", () => {
    const book = scenario();
    book.post(planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2027-07-01" }));

    const plan = planRenewal(book.state);
    expect(lines(plan)).toEqual([
      ["General Liability premium, $2M per occurrence, $4M aggregate, Jan 1 2028 to Jan 1 2029 (366 days)", 547500],
      ["Cyber Liability premium, Jan 1 2028 to Jan 1 2029 (366 days)", 182500],
    ]);
    expect(plan.netCents).toBe(730000);
  });

  it("a Cyber removed before the term end is not renewed: GL only, 365000", () => {
    const book = scenario();
    book.post(planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: "2027-07-01" }));
    expect(planRenewal(book.state).newCoverages.map((c) => c.code)).toEqual(["GL"]);
    expect(planRenewal(book.state).netCents).toBe(365000);
  });

  it("a leap term renews into a 365-day one; a cancelled policy is not renewed", () => {
    expect(planRenewal(new Book("2028-01-01").state)).toMatchObject({ termStart: "2029-01-01", termEnd: "2030-01-01", termDays: 365, netCents: 365000 });
    const book = scenario();
    book.state.policy.status = "cancelled";
    expect(() => planRenewal(book.state)).toThrow(new PolicyNotActiveError("A cancelled policy is not renewed."));
  });
});

describe("planCancellation (T4)", () => {
  const amounts = (plan: Plan) => plan.entries.map((e) => [e.type, e.amountCents]);

  it("cancel Jul 1, fully paid: GL -184000, Cyber -92000, refund 276000", () => {
    const book = scenario();
    const [gl, cyber] = [book.coverage("GL"), book.coverage("CYBER")];
    const plan = planCancellation(book.state, { cancelDate: "2027-07-01" });

    expect(plan.entries).toEqual([
      {
        type: "return_premium",
        amountCents: -184000,
        effectiveDate: "2027-07-01",
        coverageRef: gl.id,
        calc: { annualPremiumCents: 365000, coveredDays: 181, termDays: 365, from: "2027-01-01", to: "2027-07-01", chargedCents: 365000 },
        description: "General Liability return premium, Jul 1 2027 to Jan 1 2028 (184 unused days)",
      },
      {
        type: "return_premium",
        amountCents: -92000,
        effectiveDate: "2027-07-01",
        coverageRef: cyber.id,
        calc: { annualPremiumCents: 182500, coveredDays: 122, termDays: 365, from: "2027-03-01", to: "2027-07-01", chargedCents: 153000 },
        description: "Cyber Liability return premium, Jul 1 2027 to Jan 1 2028 (184 unused days)",
      },
    ]);
    expect(plan.netCents).toBe(-276000);
    expect(plan.refundCents).toBe(276000);
  });

  it("cancel Jul 1 with $35 unpaid after the correction to Feb 22: refund 272500", () => {
    const book = scenario();
    book.post(planCorrection(book.state, { coverageId: book.coverage("CYBER").id, newEffectiveDate: "2027-02-22" }));
    expect(planCancellation(book.state, { cancelDate: "2027-07-01" }).refundCents).toBe(272500);
  });

  it("Cyber corrected to Mar 8, credit not refunded, then cancel Jul 1: GL -184000, Cyber -92000, refund 279500", () => {
    const book = scenario();
    book.post(planCorrection(book.state, { coverageId: book.coverage("CYBER").id, newEffectiveDate: "2027-03-08" }));
    const plan = planCancellation(book.state, { cancelDate: "2027-07-01" });
    expect(amounts(plan)).toEqual([["return_premium", -184000], ["return_premium", -92000]]);
    expect(plan.refundCents).toBe(279500);
  });

  it("Cyber corrected to Mar 8, Refund credit 3500 still pending, then cancel Jul 1: refund 276000", () => {
    const book = scenario();
    book.post(planCorrection(book.state, { coverageId: book.coverage("CYBER").id, newEffectiveDate: "2027-03-08" }));
    book.refund(3500, "pending");
    expect(planCancellation(book.state, { cancelDate: "2027-07-01" }).refundCents).toBe(276000);
  });

  it("cancel Feb 1, before Cyber starts: GL -334000, Cyber returns all 153000, refund 487000", () => {
    const book = scenario();
    const plan = planCancellation(book.state, { cancelDate: "2027-02-01" });
    expect(amounts(plan)).toEqual([["return_premium", -334000], ["return_premium", -153000]]);
    expect(plan.entries[1]).toMatchObject({
      calc: { coveredDays: 0, from: "2027-03-01", to: "2027-03-01", chargedCents: 153000 },
      description: "Cyber Liability return premium, Mar 1 2027 to Jan 1 2028 (306 unused days)",
    });
    expect(plan.refundCents).toBe(487000);
  });

  it("cancel on the term start (flat), GL only, paid: GL -365000, refund 365000", () => {
    const book = new Book();
    book.pay();
    const plan = planCancellation(book.state, { cancelDate: "2027-01-01" });
    expect(amounts(plan)).toEqual([["return_premium", -365000]]);
    expect(plan.refundCents).toBe(365000);
  });

  it("no refund while earned premium is still owed", () => {
    const plan = planCancellation(new Book().state, { cancelDate: "2027-07-01" }); // GL never paid
    expect(amounts(plan)).toEqual([["return_premium", -184000]]);
    expect(plan.refundCents).toBe(0);
  });

  it.each(["2026-12-18", "2028-01-01"])("refuses %s, outside the term", (cancelDate) => {
    expect(() => planCancellation(scenario().state, { cancelDate })).toThrow(InvalidDateError);
  });

  it("refuses while a payment is pending, naming it", () => {
    const book = new Book();
    book.pay("pending");
    expect(() => planCancellation(book.state, { cancelDate: "2027-07-01" })).toThrow(PendingPaymentError);
    expect(() => planCancellation(book.state, { cancelDate: "2027-07-01" })).toThrow(/PAY-000001/);
  });

  it("refuses a policy that is already cancelled", () => {
    const book = scenario();
    book.state.policy.status = "cancelled";
    expect(() => planCancellation(book.state, { cancelDate: "2027-07-01" })).toThrow(PolicyNotActiveError);
  });
});

describe("refundable credit and planRefundAllocation", () => {
  /** A policy whose payments have these amounts and statuses (PAY-1, PAY-2, ...). */
  const paid = (...payments: [Cents, PaymentStatus][]): PolicyState => ({
    ...new Book().state,
    payments: payments.map(([amountCents, status], i) => ({ id: `PAY-${i + 1}`, displayId: `PAY-${i + 1}`, amountCents, status })),
  });

  it("a correction credit of 3500 is refundable", () => {
    const book = scenario();
    book.post(planCorrection(book.state, { coverageId: book.coverage("CYBER").id, newEffectiveDate: "2027-03-08" }));
    expect(refundableCreditCents(book.state)).toBe(3500);
  });

  it("credit 3500 with a 3500 refund already pending: nothing to refund", () => {
    const book = scenario();
    book.post(planCorrection(book.state, { coverageId: book.coverage("CYBER").id, newEffectiveDate: "2027-03-08" }));
    book.refund(3500, "pending");
    expect(refundableCreditCents(book.state)).toBe(0);
    expect(planRefundAllocation(book.state, 0)).toEqual([]);
  });

  it("an amount due is not a credit", () => {
    expect(refundableCreditCents(new Book().state)).toBe(0);
  });

  it("payments 365000 / 153000 / 3500, refund 276000: one slice from the 365000 payment", () => {
    const state = paid([365000, "succeeded"], [153000, "succeeded"], [3500, "succeeded"]);
    expect(planRefundAllocation(state, 276000)).toEqual([{ paymentId: "PAY-1", amountCents: 276000 }]);
  });

  it("skips a payment whose charge Stripe will not refund (disputed): a disputed 365000 + 153000, refund 3500 comes from the 153000", () => {
    const state = paid([365000, "succeeded"], [153000, "succeeded"]);
    state.payments[0].refundable = false;
    expect(planRefundAllocation(state, 3500)).toEqual([{ paymentId: "PAY-2", amountCents: 3500 }]);
  });

  it("payments 365000 / 153000, refund 400000: 365000 then 35000", () => {
    const state = paid([365000, "succeeded"], [153000, "succeeded"]);
    expect(planRefundAllocation(state, 400000)).toEqual([
      { paymentId: "PAY-1", amountCents: 365000 },
      { paymentId: "PAY-2", amountCents: 35000 },
    ]);
  });

  it("a failed 365000 and a succeeded 153000, refund 3500: one slice from the 153000 payment", () => {
    const state = paid([365000, "failed"], [153000, "succeeded"]);
    expect(planRefundAllocation(state, 3500)).toEqual([{ paymentId: "PAY-2", amountCents: 3500 }]);
  });

  it("never refunds an open, pending or canceled payment", () => {
    const state = paid([365000, "open"], [365000, "pending"], [365000, "canceled"], [3500, "succeeded"]);
    expect(planRefundAllocation(state, 3500)).toEqual([{ paymentId: "PAY-4", amountCents: 3500 }]);
  });

  it("pending and succeeded refunds use up a payment; failed ones give it back", () => {
    const state = paid([365000, "succeeded"], [153000, "succeeded"]);
    state.refunds = [
      { id: "R1", paymentId: "PAY-1", amountCents: 250000, status: "succeeded" },
      { id: "R2", paymentId: "PAY-1", amountCents: 50000, status: "pending" },
      { id: "R3", paymentId: "PAY-2", amountCents: 153000, status: "failed" },
    ];
    // PAY-1 has 65000 left, PAY-2 all 153000: the largest goes first.
    expect(planRefundAllocation(state, 200000)).toEqual([
      { paymentId: "PAY-2", amountCents: 153000 },
      { paymentId: "PAY-1", amountCents: 47000 },
    ]);
  });

  it("refuses to refund more than the payments can cover", () => {
    expect(() => planRefundAllocation(paid([3500, "succeeded"]), 3501)).toThrow(/only 3500 is refundable/);
  });
});

describe("buildStatement: the full story from SPEC Core workflow", () => {
  it("ten lines, running balance ends at 0, the reversed charge points at its reversal", () => {
    const book = scenario(); // L-000001 GL, L-000002 payment, L-000003 Cyber, L-000004 payment
    book.post(planCorrection(book.state, { coverageId: book.coverage("CYBER").id, newEffectiveDate: "2027-02-22" }));
    book.pay();
    const cancellation = book.post(planCancellation(book.state, { cancelDate: "2027-07-01" }));
    book.refund(-cancellation.netCents, "succeeded");

    const rows = buildStatement(book.state.entries);
    expect(rows.map((r) => [r.displayId, r.amountCents, r.balanceCents])).toEqual([
      ["L-000001", 365000, 365000],
      ["L-000002", -365000, 0],
      ["L-000003", 153000, 153000],
      ["L-000004", -153000, 0],
      ["L-000005", -153000, -153000],
      ["L-000006", 156500, 3500],
      ["L-000007", -3500, 0],
      ["L-000008", -184000, -184000],
      ["L-000009", -92000, -276000],
      ["L-000010", 276000, 0],
    ]);
    expect(rows.map((r) => r.reversedByDisplayId)).toEqual([null, null, "L-000005", null, null, null, null, null, null, null]);

    // Charges minus reversals and returns = earned premium: GL 181000 + Cyber 64500.
    const premiumTypes = ["premium_charge", "premium_reversal", "return_premium"];
    expect(rows.filter((r) => premiumTypes.includes(r.type)).reduce((sum, r) => sum + r.amountCents, 0)).toBe(245500);
  });

  it("an empty ledger is an empty statement", () => {
    expect(buildStatement([])).toEqual([]);
  });
});

describe("rounding property: charged - returned = earned, for every cancel date", () => {
  /** Every date of the term, from its start up to the day before its end. */
  const termDates = (termStart: string, termDays: number) =>
    Array.from({ length: termDays }, (_, i) => new Date(Date.parse(termStart) + i * 86_400_000).toISOString().slice(0, 10));

  // 100000 is the spec's case. 100001 in a 366-day term hits an exact half cent at day 183, where
  // returning proRata(unused days) instead of charged - earned is off by one. 100 makes returns round to 0.
  it.each([
    [100000, "2027-01-01", 365],
    [100000, "2028-01-01", 366],
    [100001, "2027-01-01", 365],
    [100001, "2028-01-01", 366],
    [100, "2027-01-01", 365],
    [100, "2028-01-01", 366],
  ])("annual %i, term from %s (%i days)", (annual, termStart, termDays) => {
    const book = new Book(termStart);
    book.state.coverages[0].annualPremiumCents = annual; // one full-term coverage charged exactly `annual`
    book.state.entries[0].amountCents = annual;

    let previousEarned = -1;
    termDates(termStart, termDays).forEach((cancelDate, usedDays) => {
      const plan = planCancellation(book.state, { cancelDate });
      const returned = -plan.netCents;
      const earned = annual - returned;

      expect(earned).toBe(proRata(annual, usedDays, termDays));
      expect(earned).toBeGreaterThanOrEqual(previousEarned);
      expect(plan.entries.every((e) => e.amountCents < 0)).toBe(true); // a zero return posts no line
      previousEarned = earned;
    });
  });
});

describe("payableNowCents: amount due minus payments still pending", () => {
  it("is the amount due when nothing is pending", () => {
    expect(payableNowCents(new Book().state)).toBe(365000);
  });

  it("a pending payment for the whole amount leaves nothing to pay", () => {
    const book = new Book();
    book.pay("pending");
    expect(payableNowCents(book.state)).toBe(0);
  });

  it("open, failed and canceled attempts do not count; only pending ones do", () => {
    const book = new Book();
    book.pay("open");
    book.pay("failed");
    book.pay("canceled");
    book.pay("pending", 100000);
    expect(payableNowCents(book.state)).toBe(265000);
  });

  it("a credit is nothing to pay", () => {
    const book = scenario();
    book.post(planCorrection(book.state, { coverageId: book.coverage("CYBER").id, newEffectiveDate: "2027-03-08" }));
    expect(payableNowCents(book.state)).toBe(0);
  });
});

describe("planCancellation, short-rate: the insured asked to cancel", () => {
  const amounts = (plan: Plan) => plan.entries.map((e) => [e.type, e.amountCents]);
  const shortRate = (book: Book, cancelDate: string) => planCancellation(book.state, { cancelDate, basis: "short_rate" });

  it("cancel Jul 1, fully paid: 90% of each pro-rata return comes back, GL -165600, Cyber -82800, refund 248400", () => {
    const book = scenario();
    const [gl, cyber] = [book.coverage("GL"), book.coverage("CYBER")];
    const plan = shortRate(book, "2027-07-01");

    expect(plan.entries).toEqual([
      {
        type: "return_premium",
        amountCents: -165600,
        effectiveDate: "2027-07-01",
        coverageRef: gl.id,
        calc: { annualPremiumCents: 365000, coveredDays: 181, termDays: 365, from: "2027-01-01", to: "2027-07-01", chargedCents: 365000, rule: "short_rate" },
        description: "General Liability return premium, Jul 1 2027 to Jan 1 2028 (184 unused days), short-rate 90%",
      },
      {
        type: "return_premium",
        amountCents: -82800,
        effectiveDate: "2027-07-01",
        coverageRef: cyber.id,
        calc: { annualPremiumCents: 182500, coveredDays: 122, termDays: 365, from: "2027-03-01", to: "2027-07-01", chargedCents: 153000, rule: "short_rate" },
        description: "Cyber Liability return premium, Jul 1 2027 to Jan 1 2028 (184 unused days), short-rate 90%",
      },
    ]);
    expect(plan.netCents).toBe(-248400);
    expect(plan.refundCents).toBe(248400);
  });

  it("cancel Feb 1: GL keeps the 25% minimum earned premium (-273750); Cyber had not started and returns all 153000; refund 426750", () => {
    const plan = shortRate(scenario(), "2027-02-01");
    expect(amounts(plan)).toEqual([["return_premium", -273750], ["return_premium", -153000]]);
    expect(plan.entries[0]).toMatchObject({
      calc: { coveredDays: 31, chargedCents: 365000, rule: "minimum_earned" },
      description: "General Liability return premium, Feb 1 2027 to Jan 1 2028 (334 unused days), 25% minimum earned",
    });
    expect(plan.entries[1].calc).not.toHaveProperty("rule");
    expect(plan.refundCents).toBe(426750);
  });

  it("flat on the term start: nothing was used, so everything comes back, GL -365000", () => {
    const book = new Book();
    book.pay();
    expect(amounts(shortRate(book, "2027-01-01"))).toEqual([["return_premium", -365000]]);
  });

  it("pro-rata stays the default and the broker's or insurer's basis: the golden -184000 / -92000", () => {
    const book = scenario();
    expect(planCancellation(book.state, { cancelDate: "2027-07-01", basis: "pro_rata" })).toEqual(planCancellation(book.state, { cancelDate: "2027-07-01" }));
  });

  it("the earned premium report: pro-rata until Jul 1, then everything the insurer kept, including 18400 + 9200 over pro-rata", () => {
    const book = scenario();
    book.post(shortRate(book, "2027-07-01"));

    expect(earnedPremium(book.state, "2027-06-01")).toMatchObject({ premiumCents: 269600, earnedCents: 197000 }); // GL 151000, Cyber 46000
    const after = earnedPremium(book.state, "2027-07-01");
    expect(after).toMatchObject({ premiumCents: 269600, earnedCents: 269600, unearnedCents: 0 });
    expect(after.lines.map((l) => [l.code, l.earnedCents, l.shortRateKeptCents])).toEqual([
      ["GL", 199400, 18400],
      ["CYBER", 70200, 9200],
    ]);
  });

  it("reinstating a short-rate cancellation gives back what was kept: net +248400, the policy premium is whole again", () => {
    const book = scenario();
    book.post(shortRate(book, "2027-07-01"));
    book.state.policy.status = "cancelled";
    for (const c of book.state.coverages) c.endDate = "2027-07-01";
    book.refund(248400, "succeeded");
    const plan = planReinstatement(book.state);
    expect(plan.netCents).toBe(248400);
    expect(plan.entries.filter((e) => e.type === "premium_reversal" && e.amountCents > 0).map((e) => e.amountCents)).toEqual([165600, 82800]);
  });

  it.each([
    [100000, "2027-01-01", 365],
    [100001, "2028-01-01", 366],
  ])("property, annual %i from %s (%i days): never returns more than pro-rata, always keeps 25% once in force, earned never goes down", (annual, termStart, termDays) => {
    const book = new Book(termStart);
    book.state.coverages[0].annualPremiumCents = annual;
    book.state.entries[0].amountCents = annual;

    let previousEarned = -1;
    for (let usedDays = 0; usedDays < termDays; usedDays++) {
      const cancelDate = new Date(Date.parse(termStart) + usedDays * 86_400_000).toISOString().slice(0, 10);
      const earned = annual + planCancellation(book.state, { cancelDate, basis: "short_rate" }).netCents;
      if (usedDays === 0) expect(earned, cancelDate).toBe(0);
      else {
        expect(earned, cancelDate).toBeGreaterThanOrEqual(proRata(annual, usedDays, termDays));
        expect(earned, cancelDate).toBeGreaterThanOrEqual(proRata(annual, 25, 100));
      }
      expect(earned, cancelDate).toBeGreaterThanOrEqual(previousEarned);
      previousEarned = earned;
    }
  });
});

describe("earnedPremium: policy premium, earned and unearned as of a date", () => {
  it("as of Jul 1 the unearned premium is exactly what a Jul 1 cancellation returns", () => {
    const report = earnedPremium(scenario().state, "2027-07-01");

    expect(report).toMatchObject({ asOf: "2027-07-01", premiumCents: 518000, earnedCents: 242000, unearnedCents: 276000 });
    expect(report.lines.map((l) => [l.code, l.premiumCents, l.earnedCents, l.calc.coveredDays])).toEqual([
      ["GL", 365000, 181000, 181],
      ["CYBER", 153000, 61000, 122],
    ]);
  });

  it("as of Feb 1 Cyber (from Mar 1) has earned nothing, and unearned matches the Feb 1 cancellation refund", () => {
    const report = earnedPremium(scenario().state, "2027-02-01");
    expect(report).toMatchObject({ earnedCents: 31000, unearnedCents: 487000 });
    expect(report.lines.map((l) => [l.code, l.earnedCents])).toEqual([
      ["GL", 31000],
      ["CYBER", 0],
    ]);
  });

  it("earns nothing on or before the term start, and everything from the term end on", () => {
    const state = scenario().state;
    for (const asOf of ["2026-12-18", "2027-01-01"]) expect(earnedPremium(state, asOf)).toMatchObject({ earnedCents: 0, unearnedCents: 518000 });
    for (const asOf of ["2028-01-01", "2030-06-30"]) expect(earnedPremium(state, asOf)).toMatchObject({ earnedCents: 518000, unearnedCents: 0 });
  });

  it("refuses a date that does not exist", () => {
    expect(() => earnedPremium(scenario().state, "2027-02-30")).toThrow(InvalidDateError);
  });

  it("after Cyber is corrected to Feb 22, only the live row earns: the replaced one nets to zero", () => {
    const book = scenario();
    book.post(planCorrection(book.state, { coverageId: book.coverage("CYBER").id, newEffectiveDate: "2027-02-22" }));

    const report = earnedPremium(book.state, "2027-07-01");
    expect(report).toMatchObject({ premiumCents: 521500, earnedCents: 245500, unearnedCents: 276000 });
    expect(report.lines.map((l) => [l.code, l.premiumCents, l.earnedCents, l.calc.coveredDays])).toEqual([
      ["GL", 365000, 181000, 181],
      ["CYBER", 156500, 64500, 129],
    ]);
  });

  it("a policy cancelled on Jul 1 stops earning there: earned = policy premium after it", () => {
    const book = scenario();
    book.post(planCancellation(book.state, { cancelDate: "2027-07-01" }));

    expect(earnedPremium(book.state, "2027-12-01")).toMatchObject({ premiumCents: 242000, earnedCents: 242000, unearnedCents: 0 });
    expect(earnedPremium(book.state, "2027-04-01")).toMatchObject({ earnedCents: 105500, unearnedCents: 136500 }); // GL 90 days 90000, Cyber 31 days 15500
  });

  it("a leap term divides by 366: GL as of Jul 1 2028 earns 365000 x 182 / 366", () => {
    expect(earnedPremium(new Book("2028-01-01").state, "2028-07-01")).toMatchObject({ earnedCents: 181503, unearnedCents: 183497 });
  });

  it("property: on every day of a 365- and a 366-day term, unearned = the return premium a cancellation that day posts", () => {
    for (const termStart of ["2027-01-01", "2028-01-01"]) {
      const book = new Book(termStart);
      book.post(planAddCoverage(book.state, { code: "CYBER", effectiveDate: termStart.replace("-01-01", "-03-01") }));
      const { termDays } = book.state.policy;
      for (let day = 0; day < termDays; day++) {
        const asOf = new Date(Date.parse(termStart) + day * 86_400_000).toISOString().slice(0, 10);
        const returned = -planCancellation(book.state, { cancelDate: asOf }).netCents;
        expect(earnedPremium(book.state, asOf).unearnedCents, asOf).toBe(returned);
      }
    }
  });
});

describe("planReinstatement: a cancelled policy comes back as if it was never cancelled", () => {
  const amounts = (plan: Plan) => plan.entries.map((e) => [e.type, e.amountCents]);

  /** Cancel the way the service does: post the returns, end each row on the cancel date (never before its start), refund the credit. */
  function cancel(book: Book, cancelDate: string) {
    const plan = planCancellation(book.state, { cancelDate });
    book.post(plan);
    book.state.policy.status = "cancelled";
    for (const c of book.state.coverages) c.endDate = [c.endDate, [c.effectiveDate, cancelDate].sort()[1]].sort()[0];
    if (plan.refundCents > 0) book.refund(plan.refundCents, "succeeded");
    return plan;
  }

  it("after cancel Jul 1 and its refund: each row's return premium (+) and charge (-) reversed and the row re-billed for its original dates, net +276000", () => {
    const book = scenario();
    const [gl, cyber] = [book.coverage("GL"), book.coverage("CYBER")];
    cancel(book, "2027-07-01");
    const plan = planReinstatement(book.state);

    expect(amounts(plan)).toEqual([
      ["premium_reversal", 184000],
      ["premium_reversal", -365000],
      ["premium_charge", 365000],
      ["premium_reversal", 92000],
      ["premium_reversal", -153000],
      ["premium_charge", 153000],
    ]);
    expect(plan.netCents).toBe(276000);
    expect(plan.entries[0]).toMatchObject({
      reversesEntryId: "L-000005",
      coverageRef: gl.id,
      description: "Reversal of L-000005: General Liability return premium, Jul 1 2027 to Jan 1 2028 (184 unused days)",
    });
    expect(plan.entries[5]).toMatchObject({
      coverageRef: plan.newCoverages[1].ref,
      calc: { annualPremiumCents: 182500, coveredDays: 306, termDays: 365, from: "2027-03-01", to: "2028-01-01" },
      description: "Cyber Liability premium, Mar 1 2027 to Jan 1 2028 (306 days)",
    });
    expect(plan.supersedeCoverageIds).toEqual([gl.id, cyber.id]);
    expect(plan.newCoverages.map((c) => [c.code, c.effectiveDate, c.endDate, c.annualPremiumCents])).toEqual([
      ["GL", "2027-01-01", "2028-01-01", 365000],
      ["CYBER", "2027-03-01", "2028-01-01", 182500],
    ]);

    book.post(plan);
    book.state.policy.status = "active";
    expect(book.balance).toBe(276000); // the refund comes back as amount due
    expect(earnedPremium(book.state, "2027-10-01")).toMatchObject({ premiumCents: 518000, earnedCents: 273000 + 107000 }); // as if never cancelled: GL 273 days, Cyber 214 days by Oct 1
  });

  it("a later cancellation returns only from the reinstated rows: cancel Oct 1 gives GL -92000, Cyber -46000", () => {
    const book = scenario();
    cancel(book, "2027-07-01");
    book.post(planReinstatement(book.state));
    book.state.policy.status = "active";
    book.pay();

    expect(amounts(planCancellation(book.state, { cancelDate: "2027-10-01" }))).toEqual([
      ["return_premium", -92000],
      ["return_premium", -46000],
    ]);
  });

  it("a flat cancellation of GL only: +365000, -365000, +365000, net +365000", () => {
    const book = new Book();
    book.pay();
    cancel(book, "2027-01-01");

    const plan = planReinstatement(book.state);
    expect(amounts(plan)).toEqual([
      ["premium_reversal", 365000],
      ["premium_reversal", -365000],
      ["premium_charge", 365000],
    ]);
    expect(plan.newCoverages.map((c) => [c.effectiveDate, c.endDate])).toEqual([["2027-01-01", "2028-01-01"]]);
  });

  it("brings back both General Liability stretches after a limit change, and leaves a Cyber that was removed before the cancellation ended", () => {
    const book = scenario();
    book.post(planLimitChange(book.state, { limit: "2M/4M", effectiveDate: "2027-07-01" }));
    book.post(planRemoveCoverage(book.state, { code: "CYBER", effectiveDate: "2027-04-01" })); // Cyber Mar 1 to Apr 1, ended before the cancel date
    cancel(book, "2027-05-01");

    const plan = planReinstatement(book.state);
    expect(plan.newCoverages.map((c) => [c.code, c.limitLabel, c.effectiveDate, c.endDate])).toEqual([
      ["GL", "$1M per occurrence, $2M aggregate", "2027-01-01", "2027-07-01"],
      ["GL", "$2M per occurrence, $4M aggregate", "2027-07-01", "2028-01-01"],
    ]);
    expect(plan.netCents).toBe(61000 + 276000); // what the cancellation returned: $1M May 1 to Jul 1 (61 days) and the whole $2M stretch
  });

  it("refuses a policy that is not cancelled, and one with a refund still pending", () => {
    const book = scenario();
    expect(() => planReinstatement(book.state)).toThrow(new PolicyNotCancelledError("Only a cancelled policy can be reinstated."));

    book.post(planCancellation(book.state, { cancelDate: "2027-07-01" }));
    book.state.policy.status = "cancelled";
    book.refund(276000, "pending");
    expect(() => planReinstatement(book.state)).toThrow(new PendingPaymentError("Wait for the pending refund to settle before reinstating."));
  });
});
