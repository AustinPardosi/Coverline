// What the seed creates before the scenario policy: the demo broker, Acme Robotics and its policyholder login.
import { hash } from "bcryptjs";
import { DEMO_BROKER_EMAIL, DEMO_PASSWORD, DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { db } from "@/server/db/client";
import { customers, users } from "@/server/db/schema";

export async function seedDemoPeople() {
  const passwordHash = await hash(DEMO_PASSWORD, 4);
  const [acme] = await db.insert(customers).values({ legalName: "Acme Robotics Inc.", email: DEMO_POLICYHOLDER_EMAIL, city: "San Francisco", state: "CA" }).returning();
  const [broker, owner] = await db
    .insert(users)
    .values([
      { email: DEMO_BROKER_EMAIL, passwordHash, role: "broker", name: "Jordan Lee" },
      { email: DEMO_POLICYHOLDER_EMAIL, passwordHash, role: "policyholder", customerId: acme.id, name: "Alex Kim" },
    ])
    .returning();
  return { brokerId: broker.id, acmeId: acme.id, ownerId: owner.id };
}
