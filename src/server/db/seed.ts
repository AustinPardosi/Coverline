// The demo world, built by the same services as the broker's buttons: real Stripe test payments, at the real time, no
// email. It skips what is already there, so it runs on an empty database (`npm run db:reset` empties dev first) and tops
// up one that has data (production keeps its history; `db:reset` never runs there). A book customer whose steps failed
// midway is skipped on the next run too: finish it by hand.
//   1. the demo users and Acme Robotics Inc.
//   2. Acme's scenario policy, Demo scenarios' "Paid in full" (CVL-2027-000001 on an empty database)
//   3. the demo book: six more customers, each policy in a different state (scenarioService DEMO_BOOK)
import { hash } from "bcryptjs";
import { eq } from "drizzle-orm";
import { DEMO_BROKER_EMAIL, DEMO_PASSWORD, DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { getStripe } from "@/server/integrations/stripe";
import { getPolicyWorkspace } from "@/server/services/policyService";
import { createDemoBook, createScenarioPolicy } from "@/server/services/scenarioService";
import { db, pool } from "./client";
import { customers, policies, users } from "./schema";

const deps = { stripe: getStripe() };

let [broker] = await db.select({ id: users.id }).from(users).where(eq(users.email, DEMO_BROKER_EMAIL));
if (!broker) {
  const passwordHash = await hash(DEMO_PASSWORD, 10);
  broker = await db.transaction(async (tx) => {
    const [acme] = await tx
      .insert(customers)
      .values({
        legalName: "Acme Robotics Inc.",
        email: DEMO_POLICYHOLDER_EMAIL,
        addressLine1: "500 Howard St",
        city: "San Francisco",
        state: "CA",
        postalCode: "94105",
        industry: "Robotics",
      })
      .returning({ id: customers.id });
    const [created] = await tx
      .insert(users)
      .values([
        { email: DEMO_BROKER_EMAIL, passwordHash, role: "broker", name: "Jordan Lee" },
        { email: DEMO_POLICYHOLDER_EMAIL, passwordHash, role: "policyholder", customerId: acme.id, name: "Alex Kim" },
      ])
      .returning({ id: users.id });
    return created;
  });
  console.log(`Seeded Acme Robotics Inc., ${DEMO_BROKER_EMAIL}, ${DEMO_POLICYHOLDER_EMAIL}`);
}

const [acmePolicy] = await db
  .select({ id: policies.id })
  .from(policies)
  .innerJoin(customers, eq(customers.id, policies.customerId))
  .where(eq(customers.email, DEMO_POLICYHOLDER_EMAIL))
  .limit(1);
if (!acmePolicy) {
  const { policyId } = await createScenarioPolicy(broker.id, deps);
  const ws = (await getPolicyWorkspace(policyId))!;
  console.log(`Seeded ${ws.policy.policyNumber} for Acme Robotics Inc.: ${ws.payments.map((p) => `${p.displayId} ${p.status}`).join(", ")}; balance ${ws.balanceCents}`);
}

for (const { legalName, policyId } of await createDemoBook(broker.id, deps)) {
  if (!policyId) {
    console.log(`Skipped ${legalName}: already there`);
    continue;
  }
  const ws = (await getPolicyWorkspace(policyId))!;
  console.log(`Seeded ${ws.policy.policyNumber} ${legalName}: ${ws.policy.status}, balance ${ws.balanceCents}`);
}

await pool.end();
