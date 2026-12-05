-- Sign-up conversion import (2026-12-05, lib/adsConversion). When someone
-- signs up after clicking one of OUR Google ads, the web app sends the click's
-- gclid with POST /auth/register and the API reports one "Sign up" conversion
-- to Google Ads (uploadClickConversions). The gclid is kept only until that
-- upload succeeds (or 90 days), then cleared: Google's click window is 90 days.
-- Idempotent: IF NOT EXISTS.
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_gclid text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_gclid_at timestamptz;
