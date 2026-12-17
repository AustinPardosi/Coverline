// Service seam: real Postgres, fake Stripe. Expected numbers from the golden table (CLAUDE.md).
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { InvalidDateError } from "@/domain/errors";
import { DEMO_PASSWORD } from "@/lib/demo";
import { db } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { addCoverage, issuePolicy } from "@/server/services/policyService";
import { earnedPremiumReport } from "@/server/services/reportService";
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
});
