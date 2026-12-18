-- RATING_V2 rates on the insured's annual revenue. Policies issued before it were rated at the flat RATING_V1 premiums,
-- which are what $2,500,000 of revenue gives, so they get that revenue. New policies must state theirs: no default.
ALTER TABLE "policies" ADD COLUMN "annual_revenue_cents" bigint NOT NULL DEFAULT 250000000;--> statement-breakpoint
ALTER TABLE "policies" ALTER COLUMN "annual_revenue_cents" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_revenue_check" CHECK ("policies"."annual_revenue_cents" > 0);
