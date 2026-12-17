ALTER TYPE "public"."txn_type" ADD VALUE 'renewal' BEFORE 'add_coverage';--> statement-breakpoint
ALTER TABLE "policies" ADD COLUMN "renewal_of_policy_id" uuid;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_renewal_of_policy_id_policies_id_fk" FOREIGN KEY ("renewal_of_policy_id") REFERENCES "public"."policies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policies" ADD CONSTRAINT "policies_renewal_of_policy_id_unique" UNIQUE("renewal_of_policy_id");