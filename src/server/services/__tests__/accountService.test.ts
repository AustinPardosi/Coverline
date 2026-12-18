// Service seam: real Postgres, fake Stripe. The policyholder's home: one card per policy of their own customer.
import { DEMO_REVENUE_CENTS } from "@/domain/rating";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { truncateAll } from "@/server/db/truncate";
import { listPolicyholderPolicies } from "@/server/services/accountService";
import { startBankPayment } from "@/server/services/paymentService";
import { cancelPolicy, correctEffectiveDate, getPolicyWorkspace, issuePolicy } from "@/server/services/policyService";
import { createScenarioPolicy } from "@/server/services/scenarioService";
import { seedDemoPeople } from "@/server/test/demoPeople";
import { fakeStripe } from "@/server/test/fakeStripe";

let brokerId: string;
let acmeId: string;
let stripe: ReturnType<typeof fakeStripe>;
let policyId: string;

beforeEach(async () => {
  await truncateAll(db);
  ({ brokerId, acmeId } = await seedDemoPeople());
  stripe = fakeStripe();
  ({ policyId } = await createScenarioPolicy(brokerId, { stripe })); // GL from Jan 1, Cyber from Mar 1, fully paid
});

/** SPEC step 5: Cyber corrected to Feb 22, $35.00 due. */
async function correctToFeb22() {
  const cyber = (await getPolicyWorkspace(policyId))!.coverages.find((c) => c.code === "CYBER")!;
  await correctEffectiveDate(policyId, { coverageId: cyber.id, newEffectiveDate: "2027-02-22", reason: "Start date was Feb 22 per signed application", expectedNetCents: 3500 }, brokerId, {
    email: false,
  });
}

describe("listPolicyholderPolicies", () => {
  it("gives Acme one card per policy: coverage in words, amount due, payable now and the latest document", async () => {
    await correctToFeb22();
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(await listPolicyholderPolicies(acmeId)).toEqual([
      {
        id: policyId,
        policyNumber: "CVL-2027-000001",
        status: "active",
        termStart: "2027-01-01",
        termEnd: "2028-01-01",
        cancelEffectiveDate: null,
        coverage: ["General Liability ($1M per occurrence, $2M aggregate) from Jan 1, 2027 to Jan 1, 2028.", "Cyber Liability ($1M aggregate) from Feb 22, 2027 to Jan 1, 2028."],
        balanceCents: 3500,
        payableNowCents: 3500,
        pendingPayments: [],
        latestDocument: { id: ws.documents.find((d) => d.transactionDisplayId === "CVL-2027-000001-T3")!.id, kind: "endorsement", createdAt: expect.any(Date) },
      },
    ]);
  });

  it("lists only the customer's own policies", async () => {
    const { policyId: newcoPolicy } = await issuePolicy(
      { customer: { legalName: "Newco Robotics Inc.", email: "founder@newco.test" }, termStartDate: "2027-01-01", annualRevenueCents: DEMO_REVENUE_CENTS, includeCyber: false, expectedNetCents: 365000 },
      brokerId,
      { stripe, email: false },
    );
    const newcoId = (await getPolicyWorkspace(newcoPolicy))!.customer.id;

    expect((await listPolicyholderPolicies(acmeId)).map((p) => p.policyNumber)).toEqual(["CVL-2027-000001"]);
    expect((await listPolicyholderPolicies(newcoId)).map((p) => p.policyNumber)).toEqual(["CVL-2027-000002"]);
  });

  it("shows a pending bank payment and nothing more to pay while it settles", async () => {
    await correctToFeb22();
    await startBankPayment({ policyId, customerId: acmeId, testOutcome: "processing" }, { stripe, request: { ipAddress: "203.0.113.7", userAgent: "test" } });

    const [card] = await listPolicyholderPolicies(acmeId);
    expect(card).toMatchObject({ balanceCents: 3500, payableNowCents: 0, pendingPayments: [{ amountCents: 3500, method: "us_bank_account", createdAt: expect.any(Date) }] });
  });

  it("says a coverage cancelled before it started was never in force (cancel Feb 1, Cyber from Mar 1)", async () => {
    await cancelPolicy(policyId, { cancelDate: "2027-02-01", reason: "Customer changed carrier", expectedNetCents: -487000, expectedRefundCents: 487000 }, brokerId, { stripe, email: false });

    expect((await listPolicyholderPolicies(acmeId))[0]).toMatchObject({
      status: "cancelled",
      cancelEffectiveDate: "2027-02-01",
      coverage: ["General Liability ($1M per occurrence, $2M aggregate) from Jan 1, 2027 to Feb 1, 2027.", "Cyber Liability ($1M aggregate) was cancelled before it started."],
      balanceCents: 0,
      latestDocument: { kind: "cancellation_notice" },
    });
  });
});
