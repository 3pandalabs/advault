-- AdVault for content creators, part 2 (2027-01-02). ADDITIVE and idempotent.
--
-- Money lock for our own ads (lib/spendApproval): an admin approves one exact
-- total before the ad can launch, and Google gets that total as the budget of
-- the whole campaign. NULL everywhere = every existing campaign, unchanged.
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "spend_approval_status" text;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "spend_approval_total_minor" integer;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "spend_approval_run_days" integer;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "spend_approval_reason" text;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "spend_approval_requested_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "spend_approval_reviewed_by" uuid;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "spend_approval_reviewed_at" timestamp with time zone;
--> statement-breakpoint
-- What Google was told at launch: the most this campaign can ever spend.
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "spend_cap_minor" integer;
--> statement-breakpoint
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_spend_approval_check";
--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_spend_approval_check" CHECK (
  ("spend_approval_status" is null or "spend_approval_status" in ('pending','approved','rejected'))
  and ("spend_approval_status" is null or ("spend_approval_total_minor" > 0 and "spend_approval_run_days" > 0))
  and ("spend_cap_minor" is null or "spend_cap_minor" > 0)
);
