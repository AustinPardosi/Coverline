// Empties the dev database. `npm run db:reset` seeds afterwards.
import { db, pool } from "./client";
import { truncateAll } from "./truncate";

if (process.env.NEON_BRANCH !== "dev") {
  console.error(`Refusing to reset: NEON_BRANCH is "${process.env.NEON_BRANCH ?? ""}", not "dev".`);
  process.exit(1);
}

await truncateAll(db);
console.log("Reset done.");
await pool.end();
