// Minimal seed: the two demo users and Acme Robotics (no policy yet). Run on an empty database
// (`npm run db:reset` truncates first).
import { hash } from "bcryptjs";
import { DEMO_BROKER_EMAIL, DEMO_PASSWORD, DEMO_POLICYHOLDER_EMAIL } from "../../lib/demo";
import { db, pool } from "./client";
import { customers, users } from "./schema";

const passwordHash = await hash(DEMO_PASSWORD, 10);

await db.transaction(async (tx) => {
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

  await tx.insert(users).values([
    { email: DEMO_BROKER_EMAIL, passwordHash, role: "broker", name: "Jordan Lee" },
    { email: DEMO_POLICYHOLDER_EMAIL, passwordHash, role: "policyholder", customerId: acme.id, name: "Alex Kim" },
  ]);

  console.log(`Seeded ${acme.displayId} Acme Robotics Inc., ${DEMO_BROKER_EMAIL}, ${DEMO_POLICYHOLDER_EMAIL}`);
});

await pool.end();
