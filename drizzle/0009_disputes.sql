ALTER TYPE "public"."ledger_type" ADD VALUE 'dispute';--> statement-breakpoint
ALTER TYPE "public"."ledger_type" ADD VALUE 'dispute_reversal';--> statement-breakpoint
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_entries_links_check";--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "stripe_dispute_id" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "dispute_status" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "dispute_reason" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "refundable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "one_line_per_payment_and_type" ON "ledger_entries" USING btree ("payment_id","type");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_stripe_dispute_id_unique" UNIQUE("stripe_dispute_id");--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_links_check" CHECK (("ledger_entries"."type" in ('premium_charge','return_premium') and "ledger_entries"."transaction_id" is not null and "ledger_entries"."coverage_id" is not null)
        or ("ledger_entries"."type" = 'premium_reversal' and "ledger_entries"."transaction_id" is not null and "ledger_entries"."coverage_id" is not null and "ledger_entries"."reverses_entry_id" is not null)
        or ("ledger_entries"."type" = 'payment' and "ledger_entries"."payment_id" is not null)
        or ("ledger_entries"."type" = 'refund' and "ledger_entries"."refund_id" is not null)
        or ("ledger_entries"."type" = 'refund_reversal' and "ledger_entries"."refund_id" is not null and "ledger_entries"."reverses_entry_id" is not null)
        or ("ledger_entries"."type"::text = 'dispute' and "ledger_entries"."payment_id" is not null)
        or ("ledger_entries"."type"::text = 'dispute_reversal' and "ledger_entries"."payment_id" is not null and "ledger_entries"."reverses_entry_id" is not null));