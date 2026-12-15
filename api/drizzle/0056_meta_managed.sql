-- AdVault-managed Meta ads (2026-12-15, lib/metaAds): ad account pool, an
-- approval step for internal accounts, and per-ad review status from Meta.
-- Still INTERNAL ONLY (META_ADS_MODE off|admin|internal). ADDITIVE and idempotent.
CREATE TABLE IF NOT EXISTS meta_ad_accounts (
  ad_account_id text PRIMARY KEY,
  page_id text,
  instagram_actor_id text,
  status text NOT NULL DEFAULT 'active',
  daily_spend_cap_cents integer NOT NULL DEFAULT 20000,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT meta_ad_accounts_status_check CHECK (status IN ('active', 'paused', 'disabled'))
);

-- Which pool account a campaign's Meta objects live in (NULL = the env account).
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_ad_account_id text;
-- Approval: NULL | pending_approval | approved | rejected (same shape as creatives.review_*).
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_approval_status text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_approval_reason text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_approval_requested_at timestamptz;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_approval_reviewed_by uuid;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_approval_reviewed_at timestamptz;
-- What Meta says about the ad (hourly sync).
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_effective_status text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_review_feedback text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_status_checked_at timestamptz;
