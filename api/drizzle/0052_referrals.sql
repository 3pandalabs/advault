-- Referral program (2026-11-28, lib/referrals, routes/referrals.ts). Home-grown
-- replacement for Tolt/Rewardful across AdVault + SiteVault (one shared
-- account store, so one program). Rate, months and hold live in ONE place:
-- lib/referrals/config.ts. Idempotent: IF NOT EXISTS / OR REPLACE everywhere.
--
--   users.referred_by_user_id / referred_at
--       who referred this account, set ONCE at sign-up (POST /auth/register or
--       SiteVault's POST /internal/sitevault/accounts) from the 3pl_ref
--       cookie. Write-once, enforced by the trigger below.
--   referral_partners    one row per account that opened "Refer & earn":
--                        its code and the PayPal/Wise email we pay. No bank
--                        numbers, no tax ids (W-9 is collected off-app).
--   referral_clicks      counts only: partner x day x app. No IP, no visitor id.
--   referral_commissions one row per paid Stripe payment of a referred
--                        customer. Unique per Stripe event id AND per source
--                        (our purchase/invoice/payment id), so a retried or
--                        doubled webhook never pays twice.

ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_at timestamptz;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users (referred_by_user_id) WHERE referred_by_user_id IS NOT NULL;
--> statement-breakpoint
-- Write-once: once set, referred_by_user_id / referred_at never change. The
-- only exception is the FK's own ON DELETE SET NULL (it runs as a nested
-- trigger, so pg_trigger_depth() > 1).
CREATE OR REPLACE FUNCTION users_referral_write_once() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;
  IF OLD.referred_by_user_id IS NOT NULL AND NEW.referred_by_user_id IS DISTINCT FROM OLD.referred_by_user_id THEN
    RAISE EXCEPTION 'users.referred_by_user_id is write-once';
  END IF;
  IF OLD.referred_at IS NOT NULL AND NEW.referred_at IS DISTINCT FROM OLD.referred_at THEN
    RAISE EXCEPTION 'users.referred_at is write-once';
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_users_referral_write_once ON users;
--> statement-breakpoint
CREATE TRIGGER trg_users_referral_write_once
  BEFORE UPDATE OF referred_by_user_id, referred_at ON users
  FOR EACH ROW EXECUTE FUNCTION users_referral_write_once();
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS referral_partners (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code text NOT NULL,
  payout_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referral_partners_code_check CHECK (code ~ '^[A-Z0-9]{6,16}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_referral_partners_code ON referral_partners (code);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS referral_clicks (
  partner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  app text NOT NULL,
  clicks integer NOT NULL DEFAULT 0,
  PRIMARY KEY (partner_user_id, day, app),
  CONSTRAINT referral_clicks_app_check CHECK (app IN ('advault','sitevault'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS referral_commissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  customer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app text NOT NULL,
  source_kind text NOT NULL,
  source_id text NOT NULL,
  stripe_event_id text NOT NULL,
  stripe_refs text[] NOT NULL DEFAULT '{}',
  currency_code text NOT NULL,
  gross_minor integer NOT NULL,
  revenue_minor integer NOT NULL,
  rate_bps integer NOT NULL,
  original_amount_minor integer NOT NULL,
  amount_minor integer NOT NULL,
  refunded_revenue_minor integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending',
  customer_paid_at timestamptz NOT NULL,
  payable_at timestamptz NOT NULL,
  payout_at timestamptz,
  payout_ref text,
  reversed_at timestamptz,
  reversal_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referral_commissions_app_check CHECK (app IN ('advault','sitevault')),
  CONSTRAINT referral_commissions_source_check CHECK (source_kind IN ('purchase','invoice','payment','sitevault')),
  CONSTRAINT referral_commissions_status_check CHECK (status IN ('pending','payable','paid','reversed')),
  CONSTRAINT referral_commissions_amount_check CHECK (amount_minor >= 0 AND amount_minor <= original_amount_minor),
  CONSTRAINT referral_commissions_revenue_check CHECK (revenue_minor >= 0 AND gross_minor >= revenue_minor),
  CONSTRAINT referral_commissions_currency_check CHECK (currency_code IN ('USD'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_referral_commissions_event ON referral_commissions (stripe_event_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_referral_commissions_source ON referral_commissions (source_kind, source_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_referral_commissions_partner ON referral_commissions (partner_user_id, status);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_referral_commissions_customer ON referral_commissions (customer_user_id, customer_paid_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_referral_commissions_refs ON referral_commissions USING gin (stripe_refs);
