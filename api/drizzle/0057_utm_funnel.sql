-- Funnel metrics by traffic source (2026-12-15, lib/funnel, routes/funnel.ts).
-- Admin-only view: visits -> sign-ups -> first campaign -> first ad -> first
-- payment, per utm_source / utm_campaign per day.
--
-- utm_site_visits is a counter, one row per (UTC day, utm_source, utm_medium,
-- utm_campaign): NO IP address, NO user agent, NO visitor id. The web app
-- reports a landing ONCE per browser session (POST /track/landing) when the
-- URL carries utm_source or utm_campaign. Empty string = tag not present.
--
-- users.signup_utm_*: the FIRST-touch utm tags of the browser that signed up
-- (the web app keeps them 30 days and sends them with POST /auth/register).
-- Nullable, no backfill: older accounts simply have no source. Not personal
-- data beyond "came from that link".
--
-- Idempotent (IF NOT EXISTS): migrations run at every advault-api start.

CREATE TABLE IF NOT EXISTS utm_site_visits (
  day date NOT NULL,
  utm_source text NOT NULL DEFAULT '',
  utm_medium text NOT NULL DEFAULT '',
  utm_campaign text NOT NULL DEFAULT '',
  visits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, utm_source, utm_medium, utm_campaign)
);
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_utm_source text;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_utm_medium text;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_utm_campaign text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_users_signup_utm ON users (signup_utm_source, created_at) WHERE signup_utm_source IS NOT NULL;
