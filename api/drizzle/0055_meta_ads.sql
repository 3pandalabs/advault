-- Meta (Facebook + Instagram) ads for INTERNAL products, admin-only (2026-12-14,
-- lib/metaAds). ADDITIVE and idempotent: nullable columns + one new table.
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_campaign_id text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_ad_set_id text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_ad_creative_id text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_ad_id text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_status text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_error text;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_drafted_at timestamptz;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS meta_launched_at timestamptz;
ALTER TABLE creatives ADD COLUMN IF NOT EXISTS meta_video_id text;

CREATE TABLE IF NOT EXISTS meta_ad_daily_metrics (
  campaign_id uuid NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  date date NOT NULL,
  impressions bigint NOT NULL DEFAULT 0,
  reach bigint NOT NULL DEFAULT 0,
  link_clicks bigint NOT NULL DEFAULT 0,
  spend_micros bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, date)
);
