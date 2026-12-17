// Service seam: real Postgres, fake Stripe. Expected numbers from the golden table (CLAUDE.md).
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { InvalidDateError } from "@/domain/errors";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { addCoverage, cancelPolicy, correctEffectiveDate, getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { bookSpan, commissionReport, earnedPremiumReport } from "@/server/services/reportService";
import { fakeStripe } from "@/server/test/fakeStripe";

let brokerId: string;

async function issue(legalName: string, email: string) {
  const { policyId } = await issuePolicy(
    { customer: { legalName, email }, termStartDate: "2027-01-01", includeCyber: false, expectedNetCents: 365000 },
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
