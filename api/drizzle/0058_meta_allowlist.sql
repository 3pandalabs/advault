-- Meta ads allowlist (2026-12-19, lib/metaAds): which ordinary customer
-- accounts may use Meta while META_ADS_MODE=allowlist. Admin-managed only
-- (never self-serve), default false for everyone, so this changes nothing
-- until an admin sets it AND the mode is switched on. ADDITIVE and idempotent.
ALTER TABLE users ADD COLUMN IF NOT EXISTS meta_ads_enabled boolean NOT NULL DEFAULT false;
