// The demo users, Acme Robotics Inc. and its scenario policy CVL-2027-000001, built by the same service as
// Demo scenarios, "Paid in full": real Stripe test payments, at the real time, no email. Run on an empty database
// (`npm run db:reset` empties it first).
import { hash } from "bcryptjs";
import { DEMO_BROKER_EMAIL, DEMO_PASSWORD, DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { getStripe } from "@/server/integrations/stripe";
import { createScenarioPolicy } from "@/server/services/scenarioService";
import { getPolicyWorkspace } from "@/server/services/policyService";
import { db, pool } from "./client";
import { customers, users } from "./schema";

const passwordHash = await hash(DEMO_PASSWORD, 10);

const { brokerId, acmeDisplayId } = await db.transaction(async (tx) => {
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
    .returning({ id: customers.id, displayId: customers.displayId });
  const [broker] = await tx
    .insert(users)
    .values([
      { email: DEMO_BROKER_EMAIL, passwordHash, role: "broker", name: "Jordan Lee" },
      { email: DEMO_POLICYHOLDER_EMAIL, passwordHash, role: "policyholder", customerId: acme.id, name: "Alex Kim" },
    ])
    .returning({ id: users.id });
  return { brokerId: broker.id, acmeDisplayId: acme.displayId };
});
console.log(`Seeded ${acmeDisplayId} Acme Robotics Inc., ${DEMO_BROKER_EMAIL}, ${DEMO_POLICYHOLDER_EMAIL}`);

const { policyId } = await createScenarioPolicy(brokerId, { stripe: getStripe() });
const ws = (await getPolicyWorkspace(policyId))!;
for (const line of ws.statement) console.log(`  ${line.displayId}  ${String(line.amountCents).padStart(8)}  balance ${String(line.balanceCents).padStart(8)}  ${line.description}`);
console.log(`Seeded ${ws.policy.policyNumber}: ${ws.payments.map((p) => `${p.displayId} ${p.status}`).join(", ")}; balance ${ws.balanceCents}`);

await pool.end();
