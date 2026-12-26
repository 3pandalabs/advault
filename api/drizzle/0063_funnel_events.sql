-- First-party funnel events (2026-12-26): where visitors and new users drop off.
-- ADDITIVE and idempotent. No IP, no user agent: only a coarse device class and
-- browser family. anon_id is a random id from the visitor's own localStorage.
-- Rows older than 90 days are purged by lib/funnelEvents (daily sweep).
CREATE TABLE IF NOT EXISTS "funnel_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "anon_id" text NOT NULL,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "event" text NOT NULL,
  "step" text,
  "props" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "device" text NOT NULL DEFAULT 'unknown',
  "browser" text NOT NULL DEFAULT 'other'
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "funnel_events_created_idx" ON "funnel_events" ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "funnel_events_anon_idx" ON "funnel_events" ("anon_id", "created_at");
