-- Ambassador referral program (2026-12-23, lib/ambassador). Helpers share a
-- personal link (?ref=CODE); the person who signs up gets NOTHING (Google Play
-- bans incentivised installs). ADDITIVE and idempotent (runs at every
-- advault-api start). Separate from the partner commission program of 0052
-- (referral_partners / referral_commissions), which this does not touch.

-- The ambassador code a sign-up came with: set once by POST /auth/register,
-- never changed or set later.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ambassador_code" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ambassador_tagged_at" timestamp with time zone;
--> statement-breakpoint
-- Fraud flag (same_device | ip_burst): flagged users never count as qualified.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ambassador_flag" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ambassador_flag_reason" text;
--> statement-breakpoint
-- Salted hashes only: the random device id from the browser, and the IPv4 /24
-- or IPv6 /48 of the sign-up. Neither the id nor the address is stored.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "device_hash" text;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "signup_net_hash" text;
--> statement-breakpoint
-- The key action: first ad launched (campaigns.status 'live'). Set once.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "activated_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_ambassador_code_idx" ON "users" ("ambassador_code") WHERE "ambassador_code" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_device_hash_idx" ON "users" ("device_hash") WHERE "device_hash" IS NOT NULL;
--> statement-breakpoint
-- One row per real payment that can make a referred user "paying": a plan
-- invoice paid, or a campaign creation fee paid. stripe_refs lets a refund or
-- dispute (charge.refunded on /webhooks/stripe) find the row; refunded_at is
-- the first one. Counts only; never exposed per person.
CREATE TABLE IF NOT EXISTS "ambassador_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "source_kind" text NOT NULL,
  "source_id" text NOT NULL,
  "stripe_refs" text[] DEFAULT '{}'::text[] NOT NULL,
  "paid_at" timestamp with time zone DEFAULT now() NOT NULL,
  "refunded_at" timestamp with time zone,
  CONSTRAINT "ambassador_payments_source_uq" UNIQUE ("source_kind", "source_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ambassador_payments_user_idx" ON "ambassador_payments" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ambassador_payments_refs_idx" ON "ambassador_payments" USING gin ("stripe_refs");
