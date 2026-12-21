// Meta (Facebook + Instagram) ads: admins, 3PandaLabs' own internal accounts
// (mode internal) and, only in mode "allowlist", customers an admin invited.
//
// Everything reads process.env at call time, never at import, so a test (or a
// Coolify env change + restart) is the only thing that flips it. Nothing here
// ever logs or returns a secret value.
//
//   META_ADS_MODE            off (default) | admin (admins only) | internal (admins + internal accounts)
//                            | allowlist (internal + customers an admin invited, users.meta_ads_enabled)
//   META_ADS_ACCESS_TOKEN    system-user token with ads_management
//   META_ADS_AD_ACCOUNT_ID   digits only, no "act_"
//   META_ADS_PAGE_ID         the Facebook Page the ads run as
//   META_ADS_INSTAGRAM_ACTOR_ID  optional Instagram account id
//   META_ADS_API_VERSION     default v21.0
//   META_ADS_MIN_DAILY_BUDGET_CENTS / META_ADS_MAX_DAILY_BUDGET_CENTS  per-campaign limits (500 / 5000)
//   META_ADS_ACCOUNT_DAILY_CAP_CENTS  default daily cap per ad account (20000)
//   META_SPEND_DEBIT / META_WALLET_ENFORCE  log-only (default) | on: see metaSpendDebitMode below
//   META_ADS_BRANDING_LINE   "Ad made with AdVault" line in the ad text (default on; off to remove)
// With rows in meta_ad_accounts the pool decides the ad account (and page); the
// token always comes from here, and META_ADS_AD_ACCOUNT_ID is the fallback
// when the pool is empty.
//
// This is deliberately NOT the WHATSAPP_* token: separate credential, separate
// blast radius. Setup: infra/meta-ads-setup.md.

export type MetaAdsMode = "off" | "admin" | "internal" | "allowlist";

export const DEFAULT_META_API_VERSION = "v21.0";

export function metaAdsMode(): MetaAdsMode {
  const v = (process.env.META_ADS_MODE ?? "").trim().toLowerCase();
  return v === "admin" || v === "internal" || v === "allowlist" ? v : "off";
}

/**
 * Meta spend -> wallet, two independent switches, BOTH default "log-only" (a week
 * of comparing the logs with the Mercury pool-card charges before anything moves
 * money; 2026-12-20, migration 0060):
 *   META_SPEND_DEBIT     log-only (default) | on   on = write platform='meta' ledger spend rows
 *   META_WALLET_ENFORCE  log-only (default) | on   on = the cross-platform pause actually pauses
 * Any value other than the literal "on" is log-only.
 */
export type WalletSwitch = "log-only" | "on";

export function metaSpendDebitMode(): WalletSwitch {
  return (process.env.META_SPEND_DEBIT ?? "").trim().toLowerCase() === "on" ? "on" : "log-only";
}

export function metaWalletEnforceMode(): WalletSwitch {
  return (process.env.META_WALLET_ENFORCE ?? "").trim().toLowerCase() === "on" ? "on" : "log-only";
}

export type MetaAdsConfig = {
  accessToken: string;
  adAccountId: string;
  pageId: string;
  instagramActorId: string | null;
  apiVersion: string;
};

/** The env ad account id (digits), or "" when unset. */
export function envAdAccountId(): string {
  const v = (process.env.META_ADS_AD_ACCOUNT_ID ?? "").trim().replace(/^act_/, "");
  return /^\d+$/.test(v) ? v : "";
}

/**
 * Token + page + version, with the ad account possibly empty: the pool (or the
 * env fallback) picks the account per campaign (resolveMetaConfig). Null when
 * the token or page is missing.
 */
export function metaBaseConfig(): MetaAdsConfig | null {
  const accessToken = (process.env.META_ADS_ACCESS_TOKEN ?? "").trim();
  const pageId = (process.env.META_ADS_PAGE_ID ?? "").trim();
  if (!accessToken || !/^\d+$/.test(pageId)) return null;
  const ig = (process.env.META_ADS_INSTAGRAM_ACTOR_ID ?? "").trim();
  const version = (process.env.META_ADS_API_VERSION ?? "").trim();
  return {
    accessToken,
    adAccountId: envAdAccountId(),
    pageId,
    instagramActorId: /^\d+$/.test(ig) ? ig : null,
    apiVersion: /^v\d+\.\d+$/.test(version) ? version : DEFAULT_META_API_VERSION,
  };
}

/** The credentials including the env ad account, or null when anything required is missing. */
export function metaAdsConfig(): MetaAdsConfig | null {
  const base = metaBaseConfig();
  return base && base.adAccountId ? base : null;
}

export function isMetaAdsEnabled(): boolean {
  return metaAdsMode() !== "off";
}

export function isMetaAdsConfigured(): boolean {
  return metaBaseConfig() !== null;
}

export type MetaGate = { ok: true; config: MetaAdsConfig } | { ok: false; status: number; error: string };

/** The flag and credential gate every Meta route runs first. */
export function metaGate(): MetaGate {
  if (!isMetaAdsEnabled()) return { ok: false, status: 403, error: "meta_ads_not_enabled" };
  const config = metaBaseConfig();
  if (!config) return { ok: false, status: 503, error: "meta_ads_not_configured" };
  return { ok: true, config };
}
