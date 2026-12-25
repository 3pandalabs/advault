-- Ambassador "actions" (2026-12-24, lib/ambassador): two more set-once moments
-- counted per code in GET /metrics `referrals[].actions`. ADDITIVE and
-- idempotent. No backfill: counting starts when this ships.

-- The owner's first video approval (offer cycle approved by the owner, or their
-- own uploaded video approved by review). Set once. NEVER set by rendering.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "first_video_approved_at" timestamp with time zone;
--> statement-breakpoint
-- The second paid subscription period: first invoice.paid with billing_reason
-- subscription_cycle for a referred user. Set once.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "second_payment_at" timestamp with time zone;
--> statement-breakpoint
-- Marks the ambassador_payments row that was that renewal invoice, so a later
-- refund or dispute of it (refunded_at) stops the renewal from counting.
ALTER TABLE "ambassador_payments" ADD COLUMN IF NOT EXISTS "renewal" boolean DEFAULT false NOT NULL;
