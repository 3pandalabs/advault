-- AdVault for content creators, part 1 (2027-01-02). ADDITIVE and idempotent.
--
-- 1. A campaign may target whole countries (ISO codes, lib/audience/countries)
--    instead of ZIP/PIN codes. NULL = every existing campaign, unchanged.
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "target_countries" text[];
--> statement-breakpoint
-- The zips check still guarantees a campaign names SOME area: codes, a listing
-- address, or now 1 to 5 countries chosen on purpose. Never "everywhere".
ALTER TABLE "campaigns" DROP CONSTRAINT IF EXISTS "campaigns_zips_check";
--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_zips_check" CHECK (
  coalesce(array_length("target_zip_codes", 1), 0) <= 50
  and coalesce(array_length("target_countries", 1), 0) <= 5
  and (
    coalesce(array_length("target_zip_codes", 1), 0) >= 1
    or "target_address" is not null
    or coalesce(array_length("target_countries", 1), 0) >= 1
  )
);
--> statement-breakpoint
-- 2. An ad from a video already on the creator's own YouTube channel:
--    'external' = we never uploaded it and must never touch it there.
ALTER TABLE "creatives" DROP CONSTRAINT IF EXISTS "creatives_youtube_channel_source_check";
--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_youtube_channel_source_check"
  CHECK ("youtube_channel_source" is null or "youtube_channel_source" in ('org','advertiser','external'));
