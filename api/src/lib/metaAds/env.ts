// Meta (Facebook + Instagram) ads for INTERNAL products: admins, and (mode
// "internal") 3PandaLabs' own internal accounts. Never customers.
//
// Everything reads process.env at call time, never at import, so a test (or a
// Coolify env change + restart) is the only thing that flips it. Nothing here
// ever logs or returns a secret value.
//
//   META_ADS_MODE            off (default) | admin (admins only) | internal (admins + internal accounts)
//   META_ADS_ACCESS_TOKEN    system-user token with ads_management
//   META_ADS_AD_ACCOUNT_ID   digits only, no "act_"
//   META_ADS_PAGE_ID         the Facebook Page the ads run as
//   META_ADS_INSTAGRAM_ACTOR_ID  optional Instagram account id
//   META_ADS_API_VERSION     default v21.0
//
// This is deliberately NOT the WHATSAPP_* token: separate credential, separate
// blast radius. Setup: infra/meta-ads-setup.md.

export type MetaAdsMode = "off" | "admin" | "internal";

export const DEFAULT_META_API_VERSION = "v21.0";

export function metaAdsMode(): MetaAdsMode {
  const v = (process.env.META_ADS_MODE ?? "").trim().toLowerCase();
  return v === "admin" || v === "internal" ? v : "off";
}

export type MetaAdsConfig = {
  accessToken: string;
  adAccountId: string;
  pageId: string;
  instagramActorId: string | null;
  apiVersion: string;
};

/** The credentials, or null when anything required is missing. */
export function metaAdsConfig(): MetaAdsConfig | null {
  const accessToken = (process.env.META_ADS_ACCESS_TOKEN ?? "").trim();
  const adAccountId = (process.env.META_ADS_AD_ACCOUNT_ID ?? "").trim().replace(/^act_/, "");
  const pageId = (process.env.META_ADS_PAGE_ID ?? "").trim();
  if (!accessToken || !/^\d+$/.test(adAccountId) || !/^\d+$/.test(pageId)) return null;
  const ig = (process.env.META_ADS_INSTAGRAM_ACTOR_ID ?? "").trim();
  const version = (process.env.META_ADS_API_VERSION ?? "").trim();
  return {
    accessToken,
    adAccountId,
    pageId,
    instagramActorId: /^\d+$/.test(ig) ? ig : null,
    apiVersion: /^v\d+\.\d+$/.test(version) ? version : DEFAULT_META_API_VERSION,
  };
}

export function isMetaAdsEnabled(): boolean {
  return metaAdsMode() !== "off";
}

export function isMetaAdsConfigured(): boolean {
  return metaAdsConfig() !== null;
}

export type MetaGate = { ok: true; config: MetaAdsConfig } | { ok: false; status: number; error: string };

/** The flag and credential gate every Meta route runs first. */
export function metaGate(): MetaGate {
  if (!isMetaAdsEnabled()) return { ok: false, status: 403, error: "meta_ads_not_enabled" };
  const config = metaAdsConfig();
  if (!config) return { ok: false, status: 503, error: "meta_ads_not_configured" };
  return { ok: true, config };
}
