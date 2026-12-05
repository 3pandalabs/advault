-- Admin ad funnel (2026-12-05): what happened to each sign-up's conversion
-- report to Google Ads (lib/adsConversion): 'sent' (accepted), 'rejected'
-- (Google refused it), 'failed' (we could not reach Google). NULL = no click id
-- or not reported yet. No click id is stored here. Idempotent: IF NOT EXISTS.
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_conversion_status text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_conversion_at timestamptz;
