// Writes the whole integration log (oldest first, each row with the payment, refund or email it belongs to) to
// docs/evidence/integration-log.json for the submission. It reads the database in .env.local, so point that at the
// branch whose log you want. Stored Stripe events carry PaymentIntent and Checkout client secrets: those are redacted.
import { mkdirSync, writeFileSync } from "node:fs";
import { listIntegrationEvents } from "@/server/services/eventService";
import { pool } from "./client";

const events = (await listIntegrationEvents({}, 10_000)).reverse();
const json = JSON.stringify({ exportedAt: new Date().toISOString(), branch: process.env.NEON_BRANCH, events }, (key, value) => (key === "client_secret" ? "[redacted]" : value), 2);
mkdirSync("docs/evidence", { recursive: true });
writeFileSync("docs/evidence/integration-log.json", json + "\n");
console.log(`Wrote ${events.length} integration events from the ${process.env.NEON_BRANCH} branch to docs/evidence/integration-log.json`);
await pool.end();
