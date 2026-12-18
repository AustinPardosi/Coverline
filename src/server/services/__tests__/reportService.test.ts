// Service seam: real Postgres, fake Stripe. Expected numbers from the golden table (CLAUDE.md).
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InvalidDateError } from "@/domain/errors";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { addCoverage, cancelPolicy, correctEffectiveDate, getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { asOfReport, bookSpan, commissionReport, earnedPremiumReport, journalReport } from "@/server/services/reportService";
import { fakeStripe } from "@/server/test/fakeStripe";

let brokerId: string;

async function issue(legalName: string, email: string) {
  const { policyId } = await issuePolicy(
    { customer: { legalName, email }, termStartDate: "2027-01-01", annualRevenueCents: DEMO_REVENUE_CENTS, includeCyber: false, expectedNetCents: 365000 },
    brokerId,
    { stripe: fakeStripe() },
  );
  return policyId;
}

beforeEach(async () => {
  await truncateAll(db);
  const [broker] = await db
    .insert(users)
    .values({ email: "broker@coverline.test", passwordHash: await hash(DEMO_PASSWORD, 4), role: "broker", name: "Jordan Lee" })
    .returning();
  brokerId = broker.id;
});

describe("earned premium report", () => {
  it("adds up premium, earned and unearned across the book as of a date", async () => {
    const acme = await issue("Acme Robotics Inc.", "owner@acme.test");
    await addCoverage(acme, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, brokerId);
    await issue("Newco Labs Inc.", "founder@newco.test");

    const report = await earnedPremiumReport("2027-07-01");

    expect(report.policies.map((p) => [p.policyNumber, p.legalName, p.premiumCents, p.earnedCents, p.unearnedCents])).toEqual([
      ["CVL-2027-000001", "Acme Robotics Inc.", 518000, 242000, 276000],
      ["CVL-2027-000002", "Newco Labs Inc.", 365000, 181000, 184000],
    ]);
    expect(report.totals).toEqual({ premiumCents: 883000, earnedCents: 423000, unearnedCents: 460000 });
    expect(report.policies[0].lines.map((l) => [l.code, l.earnedCents])).toEqual([
      ["GL", 181000],
      ["CYBER", 61000],
    ]);
  });

  it("refuses a date that does not exist", async () => {
    await expect(earnedPremiumReport("2027-13-01")).rejects.toThrow(InvalidDateError);
  });

  it("knows the book's span, first term start to last term end, so the report can open inside it", async () => {
    expect(await bookSpan()).toBeNull();
    await issue("Acme Robotics Inc.", "owner@acme.test");
    expect(await bookSpan()).toEqual({ start: "2027-01-01", end: "2028-01-01" });
  });

  it("opens a report page inside the book, takes the date asked for, and turns a date that does not exist into its message", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); // only Date: the Postgres client keeps its real timers
    vi.setSystemTime(new Date("2026-12-18T12:00:00Z")); // before the 2027 term starts
    try {
      await issue("Acme Robotics Inc.", "owner@acme.test");
      const opened = await asOfReport(undefined, earnedPremiumReport);
      expect(opened).toMatchObject({ today: "2026-12-18", picked: false, asOf: "2027-07-01", error: null }); // halfway through the term
      expect(opened.report?.totals.earnedCents).toBe(181000); // GL 365000 x 181 / 365: the golden Jul 1 cancel keeps this
      expect(await asOfReport("not-a-date", earnedPremiumReport)).toMatchObject({ picked: false, asOf: "2027-07-01" });
      expect(await asOfReport("2027-04-01", earnedPremiumReport)).toMatchObject({ picked: true, asOf: "2027-04-01", error: null });
      expect(await asOfReport("2027-02-30", journalReport)).toMatchObject({ asOf: "2027-02-30", report: null, error: "2027-02-30 does not exist." });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("journal: the ledger as double entry", () => {
  it("posts every line by its sign, then each policy's earning as of the date; the trial balance balances", async () => {
    const acme = await issue("Acme Robotics Inc.", "owner@acme.test");
    await addCoverage(acme, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, brokerId);
    await issue("Newco Labs Inc.", "founder@newco.test");

    const journal = await journalReport("2027-07-01");

    expect(journal.entries.map((e) => [e.policyNumber, e.lineDisplayId, e.description, e.debit, e.credit, e.amountCents])).toEqual([
      ["CVL-2027-000001", "L-000001", "General Liability premium, Jan 1 2027 to Jan 1 2028 (365 days)", "receivable", "unearned", 365000],
      ["CVL-2027-000001", "L-000002", "Cyber Liability premium, Mar 1 2027 to Jan 1 2028 (306 days)", "receivable", "unearned", 153000],
      ["CVL-2027-000001", null, "Premium earned by Jul 1, 2027", "unearned", "earned", 242000],
      ["CVL-2027-000002", "L-000003", "General Liability premium, Jan 1 2027 to Jan 1 2028 (365 days)", "receivable", "unearned", 365000],
      ["CVL-2027-000002", null, "Premium earned by Jul 1, 2027", "unearned", "earned", 181000],
    ]);
    // Nothing is paid yet: customers owe the whole 883000; 423000 of it is earned, as the earned premium report says.
    expect(journal.trialBalance.rows.map((r) => [r.account, r.debitCents, r.creditCents])).toEqual([
      ["cash", 0, 0],
      ["receivable", 883000, 0],
      ["unearned", 0, 460000],
      ["earned", 0, 423000],
    ]);
    expect(journal.trialBalance.totals).toEqual({ debitCents: 883000, creditCents: 883000 });
  });

  it("refuses a date that does not exist", async () => {
    await expect(journalReport("2027-02-30")).rejects.toThrow(InvalidDateError);
  });
});

describe("commission report", () => {
  it("pays 15% on each transaction's premium and takes it back on returns, policy by policy, T1 first", async () => {
    const acme = await issue("Acme Robotics Inc.", "owner@acme.test");
    await addCoverage(acme, { code: "CYBER", effectiveDate: "2027-03-01", reason: "Customer asked for Cyber", expectedNetCents: 153000 }, brokerId);
    const cyber = (await getPolicyWorkspace(acme))!.coverages.find((c) => c.code === "CYBER")!;
    await correctEffectiveDate(acme, { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: "Start date was Feb 22 per signed application", expectedNetCents: 3500 }, brokerId, { email: false });
    await cancelPolicy(acme, { cancelDate: "2027-07-01", reason: "Closed the business", expectedNetCents: -276000, expectedRefundCents: 0 }, brokerId, { stripe: fakeStripe(), email: false });
    await issue("Newco Labs Inc.", "founder@newco.test");

    const report = await commissionReport();

    expect(report.rate).toBe("15%");
    expect(report.transactions.map((t) => [t.transactionDisplayId, t.legalName, t.type, t.premiumCents, t.commissionCents])).toEqual([
      ["CVL-2027-000001-T1", "Acme Robotics Inc.", "new_business", 365000, 54750],
      ["CVL-2027-000001-T2", "Acme Robotics Inc.", "add_coverage", 153000, 22950],
      ["CVL-2027-000001-T3", "Acme Robotics Inc.", "correct_effective_date", 3500, 525],
      ["CVL-2027-000001-T4", "Acme Robotics Inc.", "cancellation", -276000, -41400],
      ["CVL-2027-000002-T1", "Newco Labs Inc.", "new_business", 365000, 54750],
    ]);
    expect(report.totals).toEqual({ premiumCents: 610500, commissionCents: 91575, chargebackCents: -41400 });
  });

  it("shows an empty book as zeros", async () => {
    expect(await commissionReport()).toEqual({ rate: "15%", transactions: [], totals: { premiumCents: 0, commissionCents: 0, chargebackCents: 0 } });
  });
});
