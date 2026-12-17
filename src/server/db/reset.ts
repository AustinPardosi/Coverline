// Empties every table and restarts the display-ID sequences. `npm run db:reset` seeds afterwards.
// TRUNCATE does not fire the ledger's row-level append-only trigger.
import { sql } from "drizzle-orm";
import { db, pool } from "./client";

if (process.env.NEON_BRANCH !== "dev") {
  console.error(`Refusing to reset: NEON_BRANCH is "${process.env.NEON_BRANCH ?? ""}", not "dev".`);
  process.exit(1);
}

await db.execute(sql`
  truncate ai_suggestions, integration_events, email_messages, documents, ledger_entries, refunds,
    payments, coverages, policy_transactions, policies, users, customers
  restart identity cascade`);

// RESTART IDENTITY only resets sequences owned by a column (ledger_entries.seq), not these.
for (const seq of ["customer_seq", "policy_number_seq", "ledger_seq", "payment_seq", "refund_seq", "document_seq"]) {
  await db.execute(sql.raw(`alter sequence ${seq} restart`));
}

console.log("Reset done.");
await pool.end();
