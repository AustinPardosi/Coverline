import { sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

/**
 * Empties every table and restarts the display-ID sequences. TRUNCATE does not fire the ledger's
 * row-level append-only trigger. Used by `npm run db:reset` (dev only) and the service tests (test branch).
 */
export async function truncateAll(db: NodePgDatabase<Record<string, unknown>>) {
  // RESTART IDENTITY only resets sequences owned by a column (ledger_entries.seq), so the display-ID
  // sequences restart explicitly. One round trip: no parameters, so pg sends it as a simple query.
  const sequences = ["customer_seq", "policy_number_seq", "ledger_seq", "payment_seq", "refund_seq", "document_seq", "certificate_seq", "change_request_seq"];
  await db.execute(
    sql.raw(`
      truncate ai_suggestions, change_requests, integration_events, email_messages, documents, certificates, ledger_entries, refunds,
        payments, coverages, policy_transactions, policies, users, customers
      restart identity cascade;
      ${sequences.map((seq) => `alter sequence ${seq} restart;`).join("\n")}`),
  );
}
