// SPEC "Data model" plus ai_suggestions from "AI features". The append-only trigger and the
// policy_balances view live in a hand-written migration (drizzle/0001_*), not here.
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  integer,
  jsonb,
  pgEnum,
  pgSequence,
  pgTable,
  pgView,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["broker", "policyholder"]);
export const policyStatus = pgEnum("policy_status", ["active", "cancelled"]);
export const coverageCode = pgEnum("coverage_code", ["GL", "CYBER"]);
export const txnType = pgEnum("txn_type", ["new_business", "renewal", "add_coverage", "correct_effective_date", "change_limit", "remove_coverage", "cancellation", "reinstatement"]);
export const ledgerType = pgEnum("ledger_type", [
  "premium_charge",
  "premium_reversal",
  "return_premium",
  "payment",
  "refund",
  "refund_reversal",
  "dispute",
  "dispute_reversal",
]);
export const paymentStatus = pgEnum("payment_status", ["open", "pending", "succeeded", "failed", "canceled"]);
export const paymentMethod = pgEnum("payment_method", ["card", "us_bank_account"]);
export const refundStatus = pgEnum("refund_status", ["pending", "succeeded", "failed", "canceled"]);
export const docKind = pgEnum("doc_kind", ["declarations", "endorsement", "cancellation_notice"]);
export const emailStatus = pgEnum("email_status", ["queued", "sent", "captured", "failed"]);
export const changeRequestStatus = pgEnum("change_request_status", ["open", "done", "declined"]);
export const provider = pgEnum("provider", ["stripe", "mailtrap", "openrouter"]);
export const direction = pgEnum("direction", ["inbound", "outbound"]);
export const eventOutcome = pgEnum("event_outcome", [
  "processed",
  "already_applied",
  "ignored_type",
  "ignored_unknown",
  "ignored_stale",
  "error",
]);

// One sequence per display-ID prefix. Numbers are taken by the column default on insert, so a
// refused action (validated before the insert) leaves no gap. Policy numbers need the term's
// year, so the policy service builds them from policy_number_seq at insert time.
export const customerSeq = pgSequence("customer_seq");
export const policyNumberSeq = pgSequence("policy_number_seq");
export const ledgerSeq = pgSequence("ledger_seq");
export const paymentSeq = pgSequence("payment_seq");
export const refundSeq = pgSequence("refund_seq");
export const documentSeq = pgSequence("document_seq");
export const certificateSeq = pgSequence("certificate_seq");
export const changeRequestSeq = pgSequence("change_request_seq");

const displayId = (prefix: string, seqName: string) =>
  text("display_id")
    .notNull()
    .unique()
    .default(sql.raw(`('${prefix}-' || lpad(nextval('${seqName}')::text, 6, '0'))`));

const cents = (name: string) => bigint(name, { mode: "number" });
const day = (name: string) => date(name, { mode: "string" }); // 'YYYY-MM-DD'
const moment = (name: string) => timestamp(name, { withTimezone: true }).notNull().defaultNow();
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

export const customers = pgTable("customers", {
  id: uuid("id").primaryKey().defaultRandom(),
  displayId: displayId("CUS", "customer_seq"),
  legalName: text("legal_name").notNull(),
  email: text("email").notNull(),
  addressLine1: text("address_line1"),
  city: text("city"),
  state: text("state"),
  postalCode: text("postal_code"),
  industry: text("industry"),
  stripeCustomerId: text("stripe_customer_id").unique(),
  createdAt: moment("created_at"),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: userRole("role").notNull(),
  customerId: uuid("customer_id")
    .unique() // one policyholder login per customer
    .references(() => customers.id),
  name: text("name").notNull(),
  createdAt: moment("created_at"),
});

export const policies = pgTable(
  "policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    policyNumber: text("policy_number").notNull().unique(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    productCode: text("product_code").notNull().default("STARTUP_LIABILITY"),
    status: policyStatus("status").notNull().default("active"),
    termStartDate: day("term_start_date").notNull(),
    termEndDate: day("term_end_date").notNull(), // exclusive
    termDays: integer("term_days").notNull(),
    annualRevenueCents: cents("annual_revenue_cents").notNull(), // the insured's revenue, the rating exposure (RATING_V2)
    cancelEffectiveDate: day("cancel_effective_date"),
    renewalOfPolicyId: uuid("renewal_of_policy_id")
      .unique() // a policy is renewed once
      .references((): AnyPgColumn => policies.id),
    createdAt: moment("created_at"),
  },
  (t) => [check("policies_term_check", sql`${t.termEndDate} > ${t.termStartDate}`), check("policies_revenue_check", sql`${t.annualRevenueCents} > 0`)],
);

export const policyTransactions = pgTable(
  "policy_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    displayId: text("display_id").notNull().unique(), // <policy number>-T<seq>
    policyId: uuid("policy_id")
      .notNull()
      .references(() => policies.id),
    seq: integer("seq").notNull(),
    type: txnType("type").notNull(),
    effectiveDate: day("effective_date").notNull(),
    recordedAt: moment("recorded_at"),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    correctsTransactionId: uuid("corrects_transaction_id").references((): AnyPgColumn => policyTransactions.id),
    reason: text("reason"),
    input: jsonb("input").notNull(), // exactly what the broker entered
  },
  (t) => [unique("policy_transactions_policy_seq_unique").on(t.policyId, t.seq)],
);

export const coverages = pgTable("coverages", {
  id: uuid("id").primaryKey().defaultRandom(),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => policies.id),
  code: coverageCode("code").notNull(),
  limitLabel: text("limit_label").notNull(),
  annualPremiumCents: cents("annual_premium_cents").notNull(),
  ratingVersion: text("rating_version").notNull(),
  effectiveDate: day("effective_date").notNull(),
  endDate: day("end_date").notNull(), // exclusive: term end or cancel date
  createdByTransactionId: uuid("created_by_transaction_id")
    .notNull()
    .references(() => policyTransactions.id),
  supersededByTransactionId: uuid("superseded_by_transaction_id").references(() => policyTransactions.id),
});

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    displayId: displayId("PAY", "payment_seq"),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => policies.id),
    amountCents: cents("amount_cents").notNull(),
    method: paymentMethod("method"),
    status: paymentStatus("status").notNull().default("open"),
    stripeCheckoutSessionId: text("stripe_checkout_session_id").unique(),
    stripePaymentIntentId: text("stripe_payment_intent_id").unique(),
    failureCode: text("failure_code"),
    failureMessage: text("failure_message"),
    // A card dispute on this payment, as Stripe last reported it. ponytail: one dispute per payment; a second would need a disputes table.
    stripeDisputeId: text("stripe_dispute_id").unique(),
    disputeStatus: text("dispute_status"), // Stripe's dispute status, e.g. needs_response, under_review, won, lost
    disputeReason: text("dispute_reason"), // e.g. fraudulent
    refundable: boolean("refundable").notNull().default(true), // false while Stripe will not refund the disputed charge
    createdAt: moment("created_at"),
    updatedAt: moment("updated_at"),
  },
  (t) => [check("payments_amount_check", sql`${t.amountCents} > 0`)],
);

export const refunds = pgTable(
  "refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    displayId: displayId("RFD", "refund_seq"),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => policies.id),
    paymentId: uuid("payment_id")
      .notNull()
      .references(() => payments.id),
    transactionId: uuid("transaction_id").references(() => policyTransactions.id), // the cancellation; null for a credit refund
    amountCents: cents("amount_cents").notNull(),
    status: refundStatus("status").notNull().default("pending"),
    stripeRefundId: text("stripe_refund_id").unique(),
    failureReason: text("failure_reason"),
    requestedByUserId: uuid("requested_by_user_id").references(() => users.id),
    createdAt: moment("created_at"),
    updatedAt: moment("updated_at"),
  },
  (t) => [check("refunds_amount_check", sql`${t.amountCents} > 0`)],
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seq: bigserial("seq", { mode: "number" }).notNull().unique(), // global posting order
    displayId: displayId("L", "ledger_seq"),
    policyId: uuid("policy_id")
      .notNull()
      .references(() => policies.id),
    type: ledgerType("type").notNull(),
    amountCents: cents("amount_cents").notNull(),
    effectiveDate: day("effective_date").notNull(),
    postedAt: moment("posted_at"),
    transactionId: uuid("transaction_id").references(() => policyTransactions.id),
    coverageId: uuid("coverage_id").references(() => coverages.id),
    paymentId: uuid("payment_id").references(() => payments.id),
    refundId: uuid("refund_id").references(() => refunds.id),
    reversesEntryId: uuid("reverses_entry_id")
      .unique() // a line can be reversed once
      .references((): AnyPgColumn => ledgerEntries.id),
    calc: jsonb("calc"), // {annualPremiumCents, coveredDays, termDays, from, to}
    description: text("description").notNull(),
  },
  (t) => [
    check("ledger_entries_amount_check", sql`${t.amountCents} <> 0`),
    check(
      "ledger_entries_links_check",
      sql`(${t.type} in ('premium_charge','return_premium') and ${t.transactionId} is not null and ${t.coverageId} is not null)
        or (${t.type} = 'premium_reversal' and ${t.transactionId} is not null and ${t.coverageId} is not null and ${t.reversesEntryId} is not null)
        or (${t.type} = 'payment' and ${t.paymentId} is not null)
        or (${t.type} = 'refund' and ${t.refundId} is not null)
        or (${t.type} = 'refund_reversal' and ${t.refundId} is not null and ${t.reversesEntryId} is not null)
        or (${t.type}::text = 'dispute' and ${t.paymentId} is not null)
        or (${t.type}::text = 'dispute_reversal' and ${t.paymentId} is not null and ${t.reversesEntryId} is not null)`,
    ), // ::text: a new enum value cannot be used in the migration transaction that adds it
    // A unique violation on these means "already posted", not an error.
    uniqueIndex("one_line_per_payment").on(t.paymentId).where(sql`${t.type} = 'payment'`),
    uniqueIndex("one_line_per_refund").on(t.refundId).where(sql`${t.type} = 'refund'`),
    uniqueIndex("one_reversal_per_refund").on(t.refundId).where(sql`${t.type} = 'refund_reversal'`),
    // One dispute and one dispute reversal per payment. Only payment and dispute lines carry payment_id, so no predicate
    // (an index predicate could not name the new enum values in the migration that adds them).
    uniqueIndex("one_line_per_payment_and_type").on(t.paymentId, t.type),
    uniqueIndex("one_charge_per_coverage").on(t.coverageId).where(sql`${t.type} = 'premium_charge'`),
    uniqueIndex("one_return_per_coverage").on(t.coverageId).where(sql`${t.type} = 'return_premium'`),
  ],
);

export const documents = pgTable("documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  displayId: displayId("DOC", "document_seq"),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => policies.id),
  transactionId: uuid("transaction_id")
    .notNull()
    .references(() => policyTransactions.id),
  kind: docKind("kind").notNull(),
  fileName: text("file_name").notNull(),
  pdf: bytea("pdf").notNull(), // rendered once at the transaction; downloads serve these bytes
  createdAt: moment("created_at"),
});

/** One coverage as a certificate showed it; verification compares these with the policy as it is now. */
export type CertificateCoverage = { code: "GL" | "CYBER"; name: string; limitLabel: string; effectiveDate: string; endDate: string };

// Proof of coverage for a third party. Not a transaction (it moves no money), so not in `documents`.
export const certificates = pgTable("certificates", {
  id: uuid("id").primaryKey().defaultRandom(), // also the verification link's secret: random, never listed publicly
  displayId: displayId("COI", "certificate_seq"),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => policies.id),
  issuedByUserId: uuid("issued_by_user_id")
    .notNull()
    .references(() => users.id),
  holderName: text("holder_name").notNull(),
  holderAddress: text("holder_address"),
  description: text("description"),
  additionalInsured: boolean("additional_insured").notNull(),
  coverage: jsonb("coverage").$type<CertificateCoverage[]>().notNull(), // what it showed when issued
  fileName: text("file_name").notNull(),
  pdf: bytea("pdf").notNull(), // rendered once when issued; downloads serve these bytes
  createdAt: moment("created_at"),
});

/** A change the policyholder asked for in words. The broker acts on it with the normal dialogs, then closes it. */
export const changeRequests = pgTable("change_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  displayId: displayId("CR", "change_request_seq"),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => policies.id),
  requestedByUserId: uuid("requested_by_user_id")
    .notNull()
    .references(() => users.id),
  message: text("message").notNull(),
  status: changeRequestStatus("status").notNull().default("open"),
  transactionId: uuid("transaction_id").references(() => policyTransactions.id), // the change it became, when known
  brokerNote: text("broker_note"), // shown to the policyholder
  resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id),
  createdAt: moment("created_at"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
});

export const emailMessages = pgTable("email_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  policyId: uuid("policy_id")
    .notNull()
    .references(() => policies.id),
  documentId: uuid("document_id").references(() => documents.id),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  status: emailStatus("status").notNull().default("queued"),
  mailtrapMessageId: text("mailtrap_message_id").unique(),
  error: text("error"),
  createdAt: moment("created_at"),
  updatedAt: moment("updated_at"),
});

export const integrationEvents = pgTable(
  "integration_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: provider("provider").notNull(),
    direction: direction("direction").notNull(),
    externalId: text("external_id").notNull(), // Stripe evt_ id, Mailtrap message ID, or a read-back key
    type: text("type").notNull(), // payment_intent.succeeded, POST /send, GET /messages
    payload: jsonb("payload").notNull(),
    receivedAt: moment("received_at"),
    deliveryCount: integer("delivery_count").notNull().default(1), // above 1 = the same event arrived again
    lastReceivedAt: moment("last_received_at"),
    outcome: eventOutcome("outcome"),
    error: text("error"),
    paymentId: uuid("payment_id").references(() => payments.id),
    refundId: uuid("refund_id").references(() => refunds.id),
    emailId: uuid("email_id").references(() => emailMessages.id),
  },
  (t) => [unique("integration_events_provider_direction_external_id_unique").on(t.provider, t.direction, t.externalId)],
);

export const aiSuggestions = pgTable("ai_suggestions", {
  id: uuid("id").primaryKey().defaultRandom(),
  policyId: uuid("policy_id").references(() => policies.id),
  userId: uuid("user_id").references(() => users.id),
  kind: text("kind").notNull(), // email_to_action, explain_bill, intake
  inputText: text("input_text").notNull(),
  output: jsonb("output"),
  model: text("model").notNull(),
  latencyMs: integer("latency_ms"),
  status: text("status").notNull(), // suggested, accepted, edited, rejected, failed
  transactionId: uuid("transaction_id").references(() => policyTransactions.id), // set when the broker confirms
  changeRequestId: uuid("change_request_id").references(() => changeRequests.id), // the policyholder's request the note came from
  createdAt: moment("created_at"),
});

// Created in the hand-written migration; sum() is cast to bigint so the driver returns a number.
export const policyBalances = pgView("policy_balances", {
  policyId: uuid("policy_id").notNull(),
  balanceCents: cents("balance_cents").notNull(),
}).existing();
