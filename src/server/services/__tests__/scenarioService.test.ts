// Service seam: real Postgres, fake Stripe. The scenario's numbers are SPEC "Core workflow" steps 1 to 4.
import { hash } from "bcryptjs";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_BROKER_EMAIL, DEMO_PASSWORD, DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { db } from "@/server/db/client";
import { customers, users } from "@/server/db/schema";
import { truncateAll } from "@/server/db/truncate";
import { handleStripeEvent } from "@/server/services/eventService";
import { getPolicyWorkspace } from "@/server/services/policyService";
import { createScenarioPolicy } from "@/server/services/scenarioService";
import { fakeStripe, stripeEvent } from "@/server/test/fakeStripe";

let brokerId: string;

/** What the seed creates before the scenario policy: the demo broker, Acme Robotics and its policyholder login. */
async function seedPeople() {
  const passwordHash = await hash(DEMO_PASSWORD, 4);
  const [acme] = await db.insert(customers).values({ legalName: "Acme Robotics Inc.", email: DEMO_POLICYHOLDER_EMAIL, city: "San Francisco", state: "CA" }).returning();
  const [broker] = await db
    .insert(users)
    .values([
      { email: DEMO_BROKER_EMAIL, passwordHash, role: "broker", name: "Jordan Lee" },
      { email: DEMO_POLICYHOLDER_EMAIL, passwordHash, role: "policyholder", customerId: acme.id, name: "Alex Kim" },
    ])
    .returning();
  brokerId = broker.id;
}

beforeEach(async () => {
  await truncateAll(db);
  await seedPeople();
});

describe("createScenarioPolicy", () => {
  it("issues GL from Jan 1 2027 and adds Cyber from Mar 1 for Acme Robotics, each paid at once by a server-confirmed test card, with no email", async () => {
    const stripe = fakeStripe();
    const { policyId } = await createScenarioPolicy(brokerId, { stripe });
    const ws = (await getPolicyWorkspace(policyId))!;

    expect(ws.policy).toMatchObject({ policyNumber: "CVL-2027-000001", status: "active", termStart: "2027-01-01", termEnd: "2028-01-01" });
    expect(ws.customer).toMatchObject({ displayId: "CUS-000001", legalName: "Acme Robotics Inc.", email: DEMO_POLICYHOLDER_EMAIL });
    expect(ws.statement.map((r) => [r.displayId, r.type, r.amountCents, r.balanceCents, r.transactionDisplayId])).toEqual([
      ["L-000001", "premium_charge", 365000, 365000, "CVL-2027-000001-T1"],
      ["L-000002", "payment", -365000, 0, null],
      ["L-000003", "premium_charge", 153000, 153000, "CVL-2027-000001-T2"],
      ["L-000004", "payment", -153000, 0, null],
    ]);
    expect(ws.balanceCents).toBe(0);
    expect(ws.timeline.map((t) => [t.displayId, t.type, t.effectiveDate, t.actorName])).toEqual([
      ["CVL-2027-000001-T1", "new_business", "2027-01-01", "Jordan Lee"],
      ["CVL-2027-000001-T2", "add_coverage", "2027-03-01", "Jordan Lee"],
    ]);
    expect(ws.payments.map((p) => [p.displayId, p.method, p.status, p.amountCents])).toEqual([
      ["PAY-000001", "card", "succeeded", 365000],
      ["PAY-000002", "card", "succeeded", 153000],
    ]);
    expect(ws.documents.map((d) => [d.kind, d.email])).toEqual([
      ["declarations", null],
      ["endorsement", null],
    ]);

    const creates = stripe.calls.filter((c) => c.method === "paymentIntents.create");
    expect(creates.map((c) => c.params)).toMatchObject([
      { amount: 365000, currency: "usd", allowed_payment_method_types: ["card"], payment_method: "pm_card_visa", confirm: true, metadata: { payment_id: ws.payments[0].id } },
      { amount: 153000, currency: "usd", allowed_payment_method_types: ["card"], payment_method: "pm_card_visa", confirm: true, metadata: { payment_id: ws.payments[1].id } },
    ]);
    expect(creates[0].options).toEqual({ idempotencyKey: `PAY-000001:create:${ws.payments[0].id}` });
  });

  it("the webhook that follows each payment finds it already applied: still four lines", async () => {
    const stripe = fakeStripe();
    const { policyId } = await createScenarioPolicy(brokerId, { stripe });

    expect(await handleStripeEvent(stripeEvent("evt_1", "payment_intent.succeeded", "pi_test_1"), { stripe })).toEqual({ status: 200, outcome: "already_applied" });
    expect(await handleStripeEvent(stripeEvent("evt_2", "payment_intent.succeeded", "pi_test_2"), { stripe })).toEqual({ status: 200, outcome: "already_applied" });
    expect((await getPolicyWorkspace(policyId))!.statement).toHaveLength(4);
  });

  it("each click is a fresh copy for the same customer: CVL-2027-000002 with its own lines", async () => {
    const stripe = fakeStripe();
    const first = await createScenarioPolicy(brokerId, { stripe });
    const second = await createScenarioPolicy(brokerId, { stripe });
    const [a, b] = await Promise.all([getPolicyWorkspace(first.policyId), getPolicyWorkspace(second.policyId)]);

    expect(b!.policy.policyNumber).toBe("CVL-2027-000002");
    expect(b!.customer.id).toBe(a!.customer.id);
    expect(b!.statement.map((r) => [r.displayId, r.amountCents, r.balanceCents])).toEqual([
      ["L-000005", 365000, 365000],
      ["L-000006", -365000, 0],
      ["L-000007", 153000, 153000],
      ["L-000008", -153000, 0],
    ]);
    expect(a!.balanceCents).toBe(0);
  });

  it("refuses when the seeded Acme Robotics is missing", async () => {
    await truncateAll(db);
    await expect(createScenarioPolicy(brokerId, { stripe: fakeStripe() })).rejects.toThrow("Acme Robotics Inc. not found.");
  });
});
