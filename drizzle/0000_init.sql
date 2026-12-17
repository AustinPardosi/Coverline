CREATE TYPE "public"."coverage_code" AS ENUM('GL', 'CYBER');--> statement-breakpoint
CREATE TYPE "public"."direction" AS ENUM('inbound', 'outbound');--> statement-breakpoint
CREATE TYPE "public"."doc_kind" AS ENUM('declarations', 'endorsement', 'cancellation_notice');--> statement-breakpoint
CREATE TYPE "public"."email_status" AS ENUM('queued', 'sent', 'captured', 'failed');--> statement-breakpoint
CREATE TYPE "public"."event_outcome" AS ENUM('processed', 'already_applied', 'ignored_type', 'ignored_unknown', 'ignored_stale', 'error');--> statement-breakpoint
CREATE TYPE "public"."ledger_type" AS ENUM('premium_charge', 'premium_reversal', 'return_premium', 'payment', 'refund', 'refund_reversal');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('card', 'us_bank_account');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('open', 'pending', 'succeeded', 'failed', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."policy_status" AS ENUM('active', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."provider" AS ENUM('stripe', 'mailtrap', 'openrouter');--> statement-breakpoint
CREATE TYPE "public"."refund_status" AS ENUM('pending', 'succeeded', 'failed', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."txn_type" AS ENUM('new_business', 'add_coverage', 'correct_effective_date', 'cancellation');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('broker', 'policyholder');--> statement-breakpoint
CREATE SEQUENCE "public"."customer_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."document_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."ledger_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."payment_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."policy_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."refund_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "ai_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid,
	"user_id" uuid,
	"kind" text NOT NULL,
	"input_text" text NOT NULL,
	"output" jsonb,
	"model" text NOT NULL,
	"latency_ms" integer,
	"status" text NOT NULL,
	"transaction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coverages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid NOT NULL,
	"code" "coverage_code" NOT NULL,
	"limit_label" text NOT NULL,
	"annual_premium_cents" bigint NOT NULL,
	"rating_version" text NOT NULL,
	"effective_date" date NOT NULL,
	"end_date" date NOT NULL,
	"created_by_transaction_id" uuid NOT NULL,
	"superseded_by_transaction_id" uuid
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_id" text DEFAULT ('CUS-' || lpad(nextval('customer_seq')::text, 6, '0')) NOT NULL,
	"legal_name" text NOT NULL,
	"email" text NOT NULL,
	"address_line1" text,
	"city" text,
	"state" text,
	"postal_code" text,
	"industry" text,
	"stripe_customer_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_display_id_unique" UNIQUE("display_id"),
	CONSTRAINT "customers_stripe_customer_id_unique" UNIQUE("stripe_customer_id")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_id" text DEFAULT ('DOC-' || lpad(nextval('document_seq')::text, 6, '0')) NOT NULL,
	"policy_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"kind" "doc_kind" NOT NULL,
	"file_name" text NOT NULL,
	"pdf" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_display_id_unique" UNIQUE("display_id")
);
--> statement-breakpoint
CREATE TABLE "email_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy_id" uuid NOT NULL,
	"document_id" uuid,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"status" "email_status" DEFAULT 'queued' NOT NULL,
	"mailtrap_message_id" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_messages_mailtrap_message_id_unique" UNIQUE("mailtrap_message_id")
);
--> statement-breakpoint
CREATE TABLE "integration_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "provider" NOT NULL,
	"direction" "direction" NOT NULL,
	"external_id" text NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivery_count" integer DEFAULT 1 NOT NULL,
	"last_received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" "event_outcome",
	"error" text,
	"payment_id" uuid,
	"refund_id" uuid,
	"email_id" uuid,
	CONSTRAINT "integration_events_provider_direction_external_id_unique" UNIQUE("provider","direction","external_id")
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigserial NOT NULL,
	"display_id" text DEFAULT ('L-' || lpad(nextval('ledger_seq')::text, 6, '0')) NOT NULL,
	"policy_id" uuid NOT NULL,
	"type" "ledger_type" NOT NULL,
	"amount_cents" bigint NOT NULL,
	"effective_date" date NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"transaction_id" uuid,
	"coverage_id" uuid,
	"payment_id" uuid,
	"refund_id" uuid,
	"reverses_entry_id" uuid,
	"calc" jsonb,
	"description" text NOT NULL,
	CONSTRAINT "ledger_entries_seq_unique" UNIQUE("seq"),
	CONSTRAINT "ledger_entries_display_id_unique" UNIQUE("display_id"),
	CONSTRAINT "ledger_entries_reverses_entry_id_unique" UNIQUE("reverses_entry_id"),
	CONSTRAINT "ledger_entries_amount_check" CHECK ("ledger_entries"."amount_cents" <> 0),
	CONSTRAINT "ledger_entries_links_check" CHECK (("ledger_entries"."type" in ('premium_charge','return_premium') and "ledger_entries"."transaction_id" is not null and "ledger_entries"."coverage_id" is not null)
        or ("ledger_entries"."type" = 'premium_reversal' and "ledger_entries"."transaction_id" is not null and "ledger_entries"."coverage_id" is not null and "ledger_entries"."reverses_entry_id" is not null)
        or ("ledger_entries"."type" = 'payment' and "ledger_entries"."payment_id" is not null)
        or ("ledger_entries"."type" = 'refund' and "ledger_entries"."refund_id" is not null)
        or ("ledger_entries"."type" = 'refund_reversal' and "ledger_entries"."refund_id" is not null and "ledger_entries"."reverses_entry_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_id" text DEFAULT ('PAY-' || lpad(nextval('payment_seq')::text, 6, '0')) NOT NULL,
	"policy_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"method" "payment_method",
	"status" "payment_status" DEFAULT 'open' NOT NULL,
	"stripe_checkout_session_id" text,
	"stripe_payment_intent_id" text,
	"failure_code" text,
	"failure_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_display_id_unique" UNIQUE("display_id"),
	CONSTRAINT "payments_stripe_checkout_session_id_unique" UNIQUE("stripe_checkout_session_id"),
	CONSTRAINT "payments_stripe_payment_intent_id_unique" UNIQUE("stripe_payment_intent_id"),
	CONSTRAINT "payments_amount_check" CHECK ("payments"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy_number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"product_code" text DEFAULT 'STARTUP_LIABILITY' NOT NULL,
	"status" "policy_status" DEFAULT 'active' NOT NULL,
	"term_start_date" date NOT NULL,
	"term_end_date" date NOT NULL,
	"term_days" integer NOT NULL,
	"cancel_effective_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policies_policy_number_unique" UNIQUE("policy_number"),
	CONSTRAINT "policies_term_check" CHECK ("policies"."term_end_date" > "policies"."term_start_date")
);
--> statement-breakpoint
CREATE TABLE "policy_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_id" text NOT NULL,
	"policy_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"type" "txn_type" NOT NULL,
	"effective_date" date NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_user_id" uuid,
	"corrects_transaction_id" uuid,
	"reason" text,
	"input" jsonb NOT NULL,
	CONSTRAINT "policy_transactions_display_id_unique" UNIQUE("display_id"),
	CONSTRAINT "policy_transactions_policy_seq_unique" UNIQUE("policy_id","seq")
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_id" text DEFAULT ('RFD-' || lpad(nextval('refund_seq')::text, 6, '0')) NOT NULL,
	"policy_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"transaction_id" uuid,
	"amount_cents" bigint NOT NULL,
	"status" "refund_status" DEFAULT 'pending' NOT NULL,
	"stripe_refund_id" text,
	"failure_reason" text,
	"requested_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_display_id_unique" UNIQUE("display_id"),
	CONSTRAINT "refunds_stripe_refund_id_unique" UNIQUE("stripe_refund_id"),
	CONSTRAINT "refunds_amount_check" CHECK ("refunds"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" NOT NULL,
	"customer_id" uuid,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_customer_id_unique" UNIQUE("customer_id")
);
--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_transaction_id_policy_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."policy_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coverages" ADD CONSTRAINT "coverages_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coverages" ADD CONSTRAINT "coverages_created_by_transaction_id_policy_transactions_id_fk" FOREIGN KEY ("created_by_transaction_id") REFERENCES "public"."policy_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coverages" ADD CONSTRAINT "coverages_superseded_by_transaction_id_policy_transactions_id_fk" FOREIGN KEY ("superseded_by_transaction_id") REFERENCES "public"."policy_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_transaction_id_policy_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."policy_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_events" ADD CONSTRAINT "integration_events_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_events" ADD CONSTRAINT "integration_events_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_events" ADD CONSTRAINT "integration_events_email_id_email_messages_id_fk" FOREIGN KEY ("email_id") REFERENCES "public"."email_messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_policy_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."policy_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_coverage_id_coverages_id_fk" FOREIGN KEY ("coverage_id") REFERENCES "public"."coverages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_reverses_entry_id_ledger_entries_id_fk" FOREIGN KEY ("reverses_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_transactions" ADD CONSTRAINT "policy_transactions_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_transactions" ADD CONSTRAINT "policy_transactions_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_transactions" ADD CONSTRAINT "policy_transactions_corrects_transaction_id_policy_transactions_id_fk" FOREIGN KEY ("corrects_transaction_id") REFERENCES "public"."policy_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_policy_id_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_transaction_id_policy_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."policy_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_line_per_payment" ON "ledger_entries" USING btree ("payment_id") WHERE "ledger_entries"."type" = 'payment';--> statement-breakpoint
CREATE UNIQUE INDEX "one_line_per_refund" ON "ledger_entries" USING btree ("refund_id") WHERE "ledger_entries"."type" = 'refund';--> statement-breakpoint
CREATE UNIQUE INDEX "one_reversal_per_refund" ON "ledger_entries" USING btree ("refund_id") WHERE "ledger_entries"."type" = 'refund_reversal';--> statement-breakpoint
CREATE UNIQUE INDEX "one_charge_per_coverage" ON "ledger_entries" USING btree ("coverage_id") WHERE "ledger_entries"."type" = 'premium_charge';--> statement-breakpoint
CREATE UNIQUE INDEX "one_return_per_coverage" ON "ledger_entries" USING btree ("coverage_id") WHERE "ledger_entries"."type" = 'return_premium';