-- Meta for customers, PR 2 (2026-12-20, lib/metaAds + lib/wallet): ONE wallet
-- shared by Google (YouTube) and Meta (Facebook/Instagram), with a SOFT per-platform
-- cost split. No per-platform balances. ADDITIVE and idempotent (runs at every
-- advault-api start). Nothing here changes behaviour by itself: Meta spend is
-- only debited with META_SPEND_DEBIT=on and the combined pause only runs with
-- META_WALLET_ENFORCE=on (both default log-only).

-- Which ad platform a spend row belongs to: 'google' | 'meta'. NULL for rows
-- that are not platform spend (topup, fee, refund, manual adjustment).
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS platform text;

DO $$ BEGIN
  ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_platform_check
    CHECK (platform IS NULL OR platform IN ('google','meta'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- History is Google: every spend row written so far (and its restatement
-- adjustments) carries the `gads:` key of the Google spend sync.
UPDATE ledger_entries SET platform = 'google'
  WHERE platform IS NULL AND external_ref LIKE 'gads:%';

-- Per-campaign Meta daily budget (minor units). NULL = same as daily_budget_cents
-- (what Meta used before this column existed), so existing rows are unchanged.
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_daily_budget_cents integer;

DO $$ BEGIN
  ALTER TABLE campaigns ADD CONSTRAINT campaigns_meta_budget_check
    CHECK (meta_daily_budget_cents IS NULL OR meta_daily_budget_cents > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Meta's own paused-for-funds / low-balance episode state (a campaign can run
-- on both platforms, so the Google columns cannot be shared).
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_paused_for_funds_at timestamptz;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_low_balance_alerted_at timestamptz;
