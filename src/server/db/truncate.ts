import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

/**
 * Empties every table and restarts the display-ID sequences. TRUNCATE does not fire the ledger's
 * row-level append-only trigger. Used by `npm run db:reset` (dev only) and the service tests (test branch).
 */
export async function truncateAll(db: NodePgDatabase<Record<string, unknown>>) {
  await db.execute(sql`
    truncate ai_suggestions, integration_events, email_messages, documents, ledger_entries, refunds,
      payments, coverages, policy_transactions, policies, users, customers
    restart identity cascade`);
  // RESTART IDENTITY only resets sequences owned by a column (ledger_entries.seq), not these.
  for (const seq of ["customer_seq", "policy_number_seq", "ledger_seq", "payment_seq", "refund_seq", "document_seq"]) {
    await db.execute(sql.raw(`alter sequence ${seq} restart`));
  }
}
