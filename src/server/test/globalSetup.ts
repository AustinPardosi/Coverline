// Runs once before the service tests: refuse the dev database, then migrate the test database.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

export default async function setup() {
  const url = process.env.TEST_DATABASE_URL!;
  const host = (u?: string) => (u ? new URL(u).hostname.replace("-pooler", "") : undefined);
  if ([process.env.DATABASE_URL, process.env.DATABASE_URL_UNPOOLED].some((u) => host(u) === host(url))) {
    throw new Error("TEST_DATABASE_URL points at the dev database. Service tests truncate every table; start the test database with `npm run test:db`.");
  }
  const pool = new Pool({ connectionString: url });
  await migrate(drizzle({ client: pool }), { migrationsFolder: "drizzle" });
  await pool.end();
}
