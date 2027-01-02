"use client";

import type { TargetCountry } from "@/lib/countries";
import type { AudienceFilters, TargetAddress } from "@/lib/audience";
import type { BadgeId } from "@/lib/categories/badges";
import type { ClaimFlag } from "@/lib/categories/claims";
import type { CategoryExtras } from "@/lib/categories/extras";
import type { AdSchedule } from "@/lib/schedule";
import { APP_PAYMENTS_ERROR, APP_PAYMENTS_MESSAGE, isInAndroidApp, isPaymentRequest, stripCheckoutLinks } from "@/lib/appPayments";

// Browser-side calls go to the public, Cloudflare-proxied hostname. The
// orange-to-orange restriction that forces server-side code onto
// INTERNAL_API_URL does not apply here — a real browser is not a same-account
// Worker.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
    readonly fields?: string[],
    /** The whole error body, for codes that carry more (plan_required: firstMonthIncluded). */
    readonly body?: Record<string, unknown> | null,
  ) {
    super(code);
  }
}

const ACCESS_KEY = "av_access_token";
const REFRESH_KEY = "av_refresh_token";

export function getTokens() {
  if (typeof window === "undefined") return { access: null, refresh: null };
  return {
    access: window.localStorage.getItem(ACCESS_KEY),
    refresh: window.localStorage.getItem(REFRESH_KEY),
  };
}

export function setTokens(access: string, refresh: string) {
  window.localStorage.setItem(ACCESS_KEY, access);
  window.localStorage.setItem(REFRESH_KEY, refresh);
}

export function clearTokens() {
  window.localStorage.removeItem(ACCESS_KEY);
  window.localStorage.removeItem(REFRESH_KEY);
}

// One refresh at a time. Refresh tokens are single use (the API rotates them),
// so a page whose six calls all 401 together must not send six refreshes: one
// wins, the other five 401, and they used to wipe the winner's new tokens
// (2026-11-25: signed out mid-edit). `refreshing` covers this tab; the Web Lock
// covers other tabs sharing the same localStorage.
let refreshing: Promise<string | null> | null = null;

function refreshTokens(rejected: string | null): Promise<string | null> {
  refreshing ??= withRefreshLock(() => doRefresh(rejected)).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function withRefreshLock(run: () => Promise<string | null>): Promise<string | null> {
  return typeof navigator !== "undefined" && navigator.locks
    ? navigator.locks.request("av_refresh", run)
    : run();
}

async function doRefresh(rejected: string | null): Promise<string | null> {
  const { access, refresh } = getTokens();
  // Already replaced (another call or tab refreshed, or signed in again).
  if (access && access !== rejected) return access;
  if (!refresh) return null;

  const res = await fetch(`${API_URL}/auth/refresh`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refreshToken: refresh }),
  });
  const data = res.ok ? ((await res.json()) as { accessToken: string; refreshToken: string }) : null;
  // Signed out, or in as someone else, while we waited: leave that alone.
  if (getTokens().refresh !== refresh) return getTokens().access;
  if (!data) {
    // Only a refused token ends the session; a 5xx or 429 is worth another try.
    if (res.status === 401) clearTokens();
    return null;
  }
  setTokens(data.accessToken, data.refreshToken);
  return data.accessToken;
}

// Access tokens live 15 minutes, so a 401 mid-session is expected, not
// exceptional. Retry once after refreshing; a second 401 means the refresh
// token is gone too and the caller should send the advertiser to /login.
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  // TODO(play-billing): Android app = payments on the website only (CLAUDE.md
  // "Android app: payments on the website only"). Refuse a call that starts a
  // checkout before it is sent, and drop checkout links from every response.
  const inApp = isInAndroidApp();
  if (inApp && isPaymentRequest(init.method, path)) {
    throw new ApiError(403, APP_PAYMENTS_ERROR, APP_PAYMENTS_MESSAGE);
  }
  const send = (token: string | null) =>
    fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        // Only when there IS a body. Fastify rejects a request that declares
        // application/json and then sends nothing
        // (FST_ERR_CTP_EMPTY_JSON_BODY) before routing it, so a bodyless POST
        // — launch, retry, and any other action-shaped endpoint — would fail
        // with a generic error that looks like the route is missing.
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
    });

  const token = getTokens().access;
  let res = await send(token);
  if (res.status === 401) {
    const fresh = await refreshTokens(token);
    if (fresh) res = await send(fresh);
  }

  if (!res.ok) {
    // The API answers with { error: "<code>" }; surface the code so callers can
    // map it to a specific message ("google_ads_not_configured" reads very
    // differently from a generic failure) without parsing prose.
    const body = (await res.json().catch(() => null)) as
      | {
          error?: string;
          detail?: string;
          details?: { instancePath?: string; path?: (string | number)[] }[];
        }
      | null;
    // Validation failures carry `details`; reduce them to top-level field names
    // so the form can say WHICH field was rejected.
    const fields = (body?.details ?? [])
      .map((d) => (d.instancePath ? d.instancePath.split("/")[1] : String(d.path?.[0] ?? "")))
      .filter(Boolean);
    // Still 401 after a refresh: say so, or screens fall back to their generic
    // text ("we couldn't reach Google"). /auth/* 401s mean something else.
    const signedOut = res.status === 401 && !path.startsWith("/auth/");
    const detail = body?.detail ?? (signedOut ? "You were signed out. Please sign in again." : undefined);
    throw new ApiError(res.status, body?.error ?? "request_failed", detail, fields, body as Record<string, unknown> | null);
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json()) as T;
  return inApp ? stripCheckoutLinks(data) : data;
}

// --- shared response types -------------------------------------------------

export type Me = {
  id: string;
  email: string;
  displayName: string | null;
  businessName: string | null;
  businessCategory: string | null;
  phone: string | null;
  role: "advertiser" | "admin";
  /** India pilot (api lib/india): "US" (everyone today) or "IN". Fixed at signup. */
  region?: "US" | "IN";
  /**
   * Admin "Test as customer": billed like a customer, every charge $0.50.
   * Customer screens should use actsAsAdmin() (lib/testMode), never `role`.
   */
  testAsCustomer?: boolean;
  /** Shared 3PandaLabs account: the app the account was created on. */
  signupApp?: "advault" | "sitevault";
  /** The account has a SiteVault website. */
  usesSitevault?: boolean;
  /**
   * An admin's test customer (api routes/testCustomers.ts): always test mode,
   * $0.50 charges, launch is a dry run. The dashboard offers "Back to admin".
   */
  isTestCustomer?: boolean;
  /**
   * 3PandaLabs' own account (api migration 0032): a normal full-price
   * customer, kept out of revenue numbers. The header shows "Internal · <label>".
   */
  isInternal?: boolean;
  internalLabel?: string | null;
  /**
   * Terms of Service (api lib/compliance): the dashboard shows a blocking
   * re-accept screen while `ok` is false. Absent on an older API.
   */
  terms?: { accepted: string | null; current: string; ok: boolean };
  /** WhatsApp for offer changes (api migration 0048). Absent on an older API. */
  whatsapp?: WhatsAppState;
};

/**
 * `available`: the WhatsApp offer loop runs for accounts like this one.
 * `enabled`: available AND the number + opt-in are saved. `publicNumber` /
 * `waLink` come only when enabled: never show a number that won't answer.
 */
export type WhatsAppState = {
  phone: string | null;
  optedIn: boolean;
  available: boolean;
  enabled: boolean;
  publicNumber?: string;
  waLink?: string;
};

export type Asset = {
  id: string;
  kind: "photo" | "logo";
  r2Key: string;
  contentType: string;
  originalFilename: string | null;
  createdAt: string;
};

export type CampaignStatus = "draft" | "rendering" | "ready" | "live" | "paused" | "failed";

/** Real estate only: listing/open-house ad, agent ad or "just sold" ad (api lib/realty). */
export type Realty = {
  adType: "listing" | "agent" | "sold";
  price?: string | null;
  beds?: number | null;
  baths?: number | null;
  openHouse?: { date: string; start: string; end: string } | null;
};

export type Campaign = {
  /** Set only when an admin views an internal account's campaign (read-only except Meta). */
  internalView?: { ownerLabel: string } | null;
  /** "Find my business on Google" (0051): the place picked; only the id is stored. */
  googlePlaceId?: string | null;
  showGoogleRating?: boolean;
  /** The ad account it was launched into; null until launch. */
  adAccountId: string | null;
  spendMinorToDate: number;
  pausedForFundsAt: string | null;
  id: string;
  name: string;
  businessName: string;
  businessCategory: string;
  callToAction: string;
  landingUrl: string | null;
  /** The ad video on the SiteVault site: asked for at launch (0026) / added. */
  siteVideoWanted?: boolean;
  siteVideoPushedAt?: string | null;
  /** Set when AdVault made the website with SiteVault (ciphertext; use getWebsite). */
  sitevaultEditEnc?: string | null;
  offerDetails: string | null;
  targetZipCodes: string[];
  /** Whole countries instead of codes (content creators); null = codes or an address. */
  targetCountries?: TargetCountry[] | null;
  radiusMiles: number;
  /** Real estate only: the listing a radius is drawn around (no ZIPs). */
  targetAddress: TargetAddress | null;
  /** null = everyone. */
  audienceFilters: AudienceFilters | null;
  /** Days + hours the ad may show; null = every day, all day (migration 0037). */
  adSchedule?: AdSchedule | null;
  /**
   * "spread" = AdVault picks the days from the ad budget (api
   * lib/schedule/spread.ts, migration 0042); "custom" = the owner's schedule.
   */
  scheduleMode?: "spread" | "custom";
  /** Real estate only: listing or agent ad (api lib/realty). */
  realty?: Realty | null;
  dailyBudgetCents: number;
  currencyCode: string;
  /** 7 or 14 days; null = always on (migration 0033). */
  runDays?: number | null;
  /** Last serving day (YYYY-MM-DD), set at launch for a 1-/2-week run. */
  endsOn?: string | null;
  status: CampaignStatus;
  googleCampaignResourceName: string | null;
  launchError: string | null;
  launchedAt: string | null;
  createdAt: string;
  // Google's own review of the launched ad, copied hourly by the renderer.
  // Raw Google enums (ad_group_ad.policy_summary); null until first checked.
  googleAdApprovalStatus?: string | null;
  googleAdReviewStatus?: string | null;
  googleAdPolicyTopics?: string[];
  googleAdPolicyCheckedAt?: string | null;
  // Client attestation & compliance (api migration 0043, lib/compliance).
  /** The unguessable id in the public "Report this ad" link. */
  publicId?: string;
  /** needs_review: launch waits for an AdVault admin. taken_down: AdVault removed it. */
  complianceStatus?: "ok" | "needs_review" | "taken_down";
  complianceReasons?: ComplianceReason[] | null;
  takenDownAt?: string | null;
  takenDownReason?: string | null;
};

/** One flagged phrase on a campaign (api lib/compliance/claimRules). */
export type ComplianceReason = { id: string; phrase: string; reason: string; field: string; approved?: boolean };

/** The client's two ticks, sent with order / generate / redo / upload / launch. */
export type Attestation = { accuracy: true; media: true; version: string };

export type VideoReviewStatus = "pending_review" | "approved" | "rejected";

export type AdScript = {
  hook: string;
  scenes: { assetIndex: number; caption: string; durationSeconds: number }[];
  callToAction: string;
  endCardText: string;
  voiceoverText: string;
};

export type Creative = {
  id: string;
  campaignId: string;
  aspectRatio: "16:9" | "9:16";
  /** 1 = first make of the campaign's ad, +1 per redo. */
  version?: number;
  script: AdScript | null;
  scriptSource: "ai" | "fallback" | "manual" | null;
  renderStatus: "queued" | "rendering" | "ready" | "failed";
  renderError: string | null;
  videoKey: string | null;
  thumbnailKey: string | null;
  durationSeconds: number | null;
  createdAt: string;
  // 'upload' = a finished MP4 the advertiser (or an admin) uploaded; it has no
  // script and cannot be edited or re-rendered.
  kind: "standard" | "cinematic" | "upload";
  /** engine "reformat" = AdVault made this shape from the owner's other-shape video. */
  renderInfo?: { engine?: string; from?: string; title?: string; channelName?: string } | null;
  googleAdResourceName: string | null;
  // AdVault's review of an uploaded video; null for everything AdVault made.
  reviewStatus: VideoReviewStatus | null;
  reviewReason: string | null;
  reviewedAt: string | null;

  // Whether this ad exists on YouTube yet, which is a harder requirement than
  // it sounds: a Google Ads video ad references a YouTube video id, never an
  // MP4 URL, so a creative with no id here cannot be attached to a campaign
  // and the campaign cannot serve. Shown separately from renderStatus for
  // exactly that reason — "your video is ready" and "your ad can run" are two
  // different statements.
  youtubeVideoId: string | null;
  youtubeUploadStatus: "pending" | "uploading" | "done" | "failed";
  youtubeUploadError: string | null;
  /** "external" = the creator's own video, used by link. */
  youtubeChannelSource: "org" | "advertiser" | "external" | null;
};

// Where this advertiser's ads get published. 'org' is the default and needs
// nothing from them; 'advertiser' means they connected their own channel.
export type YouTubeChannelStatus = {
  effectiveSource: "org" | "advertiser";
  ownChannel: {
    channelId: string;
    title: string | null;
    status: "active" | "revoked";
    connectedAt: string;
  } | null;
  canConnectOwnChannel: boolean;
  orgChannelConfigured: boolean;
  orgChannelTitle: string | null;
  // The honest answer to "can my ads actually run": false means uploads are
  // queueing up with nothing to drain them and no launch can succeed.
  uploadsPossible: boolean;
};

// Who pays Google. 'platform' means AdVault's card is behind the account and
// the wallet is live; 'customer' means the advertiser's own card is, and the
// wallet is irrelevant to them. Getting this wrong on screen shows someone a
// balance that has nothing to do with their campaigns.
export type BillingMode = "platform" | "customer";

export type BillingLinkStatus = "pending" | "invited" | "active" | "failed" | null;

export type AdAccount = {
  isManaged: boolean;
  provisionStatus: string | null;
  provisionError: string | null;
  id: string;
  // Null while 3PandaLabs is still creating the account in Google Ads.
  customerId: string | null;
  descriptiveName: string | null;
  currencyCode: string | null;
  isTestAccount: "yes" | "no" | "unknown";
  status: "active" | "revoked";
  connectedAt: string;
  billingMode: BillingMode;
  billingLinkStatus: BillingLinkStatus;
  billingConfirmedAt: string | null;
  // Where the advertiser enters a card. Only set for managed accounts they pay
  // for themselves — there is no API that adds a payment method, so this link
  // is the whole of that step.
  billingUrl: string | null;
};

export type BillingStatus = AdAccount & {
  billingConfigured: boolean;
  invitationState?: string;
  polling: boolean;
  billingDetail?: string;
};

export type BillingOptions = {
  modes: BillingMode[];
  /** True only when both modes are offered — otherwise there is nothing to ask. */
  prompt: boolean;
  mccConfigured: boolean;
};

// --- endpoint wrappers -----------------------------------------------------

export const getMe = () => api<Me>("/auth/me");

/**
 * Saves the WhatsApp number (any format with a country code; the API stores
 * E.164) and/or the opt-in. `phone: null` removes the number and the opt-in.
 * Throws ApiError invalid_phone / whatsapp_opt_in_needs_phone.
 */
export const updateWhatsApp = (body: { phone?: string | null; whatsappOptIn?: boolean }) =>
  api<{ whatsapp?: WhatsAppState }>("/auth/me", { method: "PATCH", body: JSON.stringify(body) });
/** Admins only (403 otherwise). */
export const setTestAsCustomer = (on: boolean) =>
  api<{ testAsCustomer: boolean }>("/auth/me/test-mode", { method: "PATCH", body: JSON.stringify({ on }) });
// --- admin test customers (api routes/testCustomers.ts) ----------------------

export type TestCustomer = { id: string; name: string; createdAt: string };

/** A real admin's test customers (also from inside one). 403 for everyone else. */
export const listTestCustomers = () =>
  api<{ customers: TestCustomer[]; current: string | null }>("/test-customers");

export const createTestCustomer = (name: string) =>
  api<TestCustomer>("/test-customers", { method: "POST", body: JSON.stringify({ name }) });

/** Swaps this browser's session to the other account; the old session is ended. */
async function swapSession(path: string) {
  const tokens = await api<{ accessToken: string; refreshToken: string }>(path, {
    method: "POST",
    body: JSON.stringify({ refreshToken: getTokens().refresh ?? undefined }),
  });
  setTokens(tokens.accessToken, tokens.refreshToken);
}

/** Become this test customer in this browser. */
export const switchToTestCustomer = (id: string) => swapSession(`/test-customers/${id}/switch`);

/** Leave the test customer and become the admin again. */
export const backToAdmin = () => swapSession("/test-customers/back");

export const listCampaigns = () => api<Campaign[]>("/campaigns");
export const getCampaign = (id: string) =>
  api<Campaign & { creatives: Creative[] }>(`/campaigns/${id}`);
export const listAssets = () => api<Asset[]>("/assets");

// Ad performance, read from the API's copy of Google's report (refreshed hourly
// by the renderer). Money is already formatted server-side in the campaign's
// currency; rates are 0..1.
export type MetricSummary = {
  impressions: number;
  views: number;
  clicks: number;
  spendMinor: number;
  spendDisplay: string;
  costPerViewMinor: number | null;
  costPerViewDisplay: string | null;
  ctr: number | null;
  viewRate: number | null;
};

export type CampaignMetrics = {
  campaignId: string;
  launched: boolean;
  days: number;
  since: string;
  currency: string;
  note: string;
  totals: MetricSummary | null;
  daily: (MetricSummary & { date: string })[];
  lastSyncedAt: string | null;
};

/** GET /campaigns/stats: the dashboard list's stats row, launched campaigns only. */
export type CampaignStats = {
  campaignId: string;
  currency: string;
  /** The AdVault ad budget pays (platform billing): the campaign page has the top-up card. */
  walletPays: boolean;
  /**
   * Visits to advault.3pandalabs.com from this ad (api migration 0045). null
   * when the ad lands anywhere else (we can't see those visits): show nothing.
   * Optional: an older API omits it.
   */
  siteVisits?: number | null;
  /** Totals since launch; null until Google's first numbers arrive. */
  totals: MetricSummary | null;
  lastSyncedAt: string | null;
};
export const getCampaignStats = () => api<{ note: string; campaigns: CampaignStats[] }>("/campaigns/stats");

export type AdminMetrics = {
  days: number;
  since: string;
  note: string;
  totals: Record<string, AdminSiteTotals>;
  campaigns: {
    campaignId: string;
    name: string;
    businessName: string;
    userEmail: string;
    status: string;
    currency: string;
    googleCustomerId: string | null;
    launchedAt: string | null;
    lastSyncedAt: string | null;
    totals: AdminSiteTotals;
  }[];
};
/**
 * Ad click tracking (api migration 0045): visits to advault.3pandalabs.com
 * from the ad (utm_campaign) and sign-ups after one, in the same range.
 * Optional: an older API omits them.
 */
type AdminSiteTotals = MetricSummary & { siteVisits?: number; signups?: number };

// Admin only (the API enforces it).
export const getAdminMetrics = (days = 7) => api<AdminMetrics>(`/admin/metrics?days=${days}`);

export type BusinessSegment =
  | "regular" | "live" | "paused" | "lapsed" | "trying" | "new" | "stalled" | "never_started";
export type AdminBusiness = {
  generatedAt: string;
  /** fal credit, read hourly; null until the first reading (needs FAL_BILLING_KEY). */
  fal: {
    balance: number;
    checkedAt: string;
    level: "ok" | "low" | "critical";
    threshold: number;
    critical: number;
    burnPerDay: number | null;
    runwayDays: number | null;
  } | null;
  totals: { customers: number; signups7d: number; signups30d: number; liveNow: number; adsMade: number; totalViews: number };
  funnel: { step: string; count: number }[];
  segments: { key: BusinessSegment; label: string; hint: string; count: number }[];
  categories: { category: string; customers: number; campaigns: number; ads_made: number; launched: number; views: number }[];
  revenue: { source: string; currency: string; count: number; last30Display: string; allTimeDisplay: string }[];
  topAds: {
    campaignId: string; businessName: string; category: string; email: string; status: string;
    views: number; clicks: number; viewRate: number | null; costPerView: number | null;
  }[];
  customers: {
    id: string; email: string; businessName: string | null; category: string | null; createdAt: string;
    segment: BusinessSegment; photos: number; campaigns: number; adsMade: number; paidAds: number;
    launched: number; liveNow: number; views: number; revenueDisplay: string; lastActivityAt: string | null;
  }[];
  /** 3PandaLabs' own accounts (0032): paid full price, not in customers or revenue. */
  internal?: { id: string; email: string; label: string | null; paidMinor: number; paidDisplay: string; last30Display: string }[];
};
// Admin only (the API enforces it): customers, funnel, groups, categories.
export const getAdminBusiness = () => api<AdminBusiness>("/admin/business");

// Funnel by traffic source (api GET /admin/funnel, migration 0057). Admin only.
export type FunnelCounts = { visits: number; signups: number; firstCampaign: number; firstAd: number; firstPayment: number };
export type AdminFunnel = {
  from: string;
  to: string;
  bySource: ({ source: string; campaign: string } & FunnelCounts)[];
  rows: ({ day: string; source: string; campaign: string } & FunnelCounts)[];
};
export const getAdminFunnel = (from: string, to: string) =>
  api<AdminFunnel>(`/admin/funnel?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);

// Per-step funnel events (GET /admin/funnel-events, api migration 0063).
export type AdminFunnelEvents = {
  from: string;
  to: string;
  perDay: { day: string; event: string; events: number; sessions: number }[];
  dropOff: { key: string; sessions: number; ofFirst: number | null; ofPrev: number | null }[];
  sessions: {
    session: string;
    user: string | null;
    startedAt: string;
    events: { event: string; step: string | null; props: Record<string, string | number | boolean>; at: string }[];
  }[];
};
export const getAdminFunnelEvents = (from: string, to: string) =>
  api<AdminFunnelEvents>(`/admin/funnel-events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);

export const getCampaignMetrics = (id: string, days = 7) =>
  api<CampaignMetrics>(`/campaigns/${id}/metrics?days=${days}`);

// "How your ad is doing" (GET /campaigns/:id/results, 2026-11-19).
export type ResultsRange = "7d" | "30d" | "all";
export type ResultsBreakdownItem = {
  segment: string;
  label: string;
  share: number;
  impressions: number;
  views: number;
  clicks: number;
  spendMinor: number;
};
/** null = Google reported nothing for it yet (or withheld it): "Not enough views yet". */
export type ResultsBreakdown = ResultsBreakdownItem[] | null;
export type CampaignResults =
  | { campaignId: string; launched: false; range: ResultsRange }
  | {
      campaignId: string;
      launched: true;
      range: ResultsRange;
      since: string;
      currency: string;
      note: string;
      totals: {
        impressions: number;
        views: number;
        clicks: number;
        spendMinor: number;
        spendDisplay: string;
        costMicros: number;
        costPerViewMinor: number | null;
        costPerViewDisplay: string | null;
        costPerClickMinor: number | null;
        costPerClickDisplay: string | null;
      } | null;
      balance: { balanceMinor: number; display: string; daysLeft: number | null } | null;
      trend: { date: string; views: number; clicks: number; spendMinor: number; costPerViewMinor: number | null }[];
      breakdowns: {
        age: ResultsBreakdown;
        gender: ResultsBreakdown;
        device: ResultsBreakdown;
        network: ResultsBreakdown;
        location: ResultsBreakdown;
        hour: ResultsBreakdown;
        dayOfWeek: ResultsBreakdown;
      };
      /** Conservative "focus on them?" cards (api lib/adMetrics/suggestions.ts); often []. */
      suggestions?: ResultsSuggestion[];
      /** "Leads from your website" from this ad (api lib/leads); absent on an older API. */
      websiteLeads?: { quote: number; callback: number; booking: number; total: number } | null;
      lastSyncedAt: string | null;
    };
export type ResultsSuggestion = {
  id: string;
  dimension: "age" | "gender" | "dayOfWeek" | "hour";
  metric: "click" | "view";
  label: string;
  message: string;
  question: string;
  action: string;
  /** Body for PUT /campaigns/:id/targeting. */
  apply: { audienceFilters: AudienceFilters } | { adSchedule: AdSchedule };
  reachWarning: string;
};
export const getCampaignResults = (id: string, range: ResultsRange = "7d") =>
  api<CampaignResults>(`/campaigns/${id}/results?range=${range}`);

export const listAdAccounts = () =>
  api<{ configured: boolean; managedOffered?: boolean; accounts: AdAccount[] }>("/ad-accounts");

export function login(email: string, password: string) {
  return api<{ accessToken: string; refreshToken: string }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

// One-tap sign-in from SiteVault (2026-11-20): exchange the 60 s, single-use
// token SiteVault put in /auth/handoff?t= for the normal token pair. Any
// refusal is ApiError("handoff_refused"); the page then shows /login.
export function exchangeSigninHandoff(token: string) {
  return api<{ accessToken: string; refreshToken: string }>("/auth/handoff", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

/**
 * A one-time (60 s) SiteVault link that signs this user in there and opens
 * `to` (a SiteVault path). null = use the plain SiteVault link (not set up,
 * or an admin, who signs in by hand).
 */
export function sitevaultSigninUrl(to: string) {
  return api<{ url: string | null }>("/auth/sitevault-handoff", {
    method: "POST",
    body: JSON.stringify({ to }),
  });
}

export function register(input: {
  email: string;
  password: string;
  displayName?: string;
  businessName?: string;
  businessCategory?: string;
  /** The signup checkbox: the Terms version shown (api lib/compliance). */
  termsVersion?: string;
  /** The ad that brought them, last 30 days (lib/adAttribution, api migration 0045). */
  adCampaignId?: string;
  gclid?: string;
  /** First-touch utm tags, last 30 days (lib/utmAttribution, api migration 0057). */
  utm?: { source?: string; medium?: string; campaign?: string };
  /** Optional mobile for WhatsApp, with country code (api migration 0048). */
  phone?: string;
  whatsappOptIn?: boolean;
  /** The 3pl_ref cookie's partner code (lib/referral.ts, api migration 0052). */
  referralCode?: string;
  /** The av_ref cookie's ambassador code + random device id (lib/ambassador.ts, api migration 0061). */
  ref?: string;
  deviceId?: string;
  /** India pilot: the page they signed up on ("IN" from /in/*). Fixed for good. */
  region?: "US" | "IN";
}) {
  return api<{ accessToken: string; refreshToken: string }>("/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// Referral program (api routes/referrals.ts, migration 0052).
export type ReferralProgram = {
  ratePercent: number;
  months: number;
  holdDays: number;
  minPayoutMinor: number;
  cookieDays: number;
  currency: string;
};
export type ReferralMe = {
  code: string;
  payoutEmail: string | null;
  clicks: number;
  signups: number;
  payingCustomers: number;
  pendingMinor: number;
  payableMinor: number;
  paidMinor: number;
  currency: string;
  links: { advault: string; sitevault: string };
  program: ReferralProgram;
};
export function getReferralMe() {
  return api<ReferralMe>("/referrals/me");
}
export function setReferralPayoutEmail(payoutEmail: string) {
  return api<{ payoutEmail: string | null }>("/referrals/me/payout-email", {
    method: "PUT",
    body: JSON.stringify({ payoutEmail }),
  });
}

// Password reset. request is enumeration-safe (always resolves); confirm throws
// ApiError("invalid_or_expired_token") on a bad or spent link.
export function requestPasswordReset(email: string) {
  return api<void>("/auth/password-reset/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function confirmPasswordReset(token: string, password: string) {
  return api<void>("/auth/password-reset/confirm", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  });
}

export function createCampaign(input: {
  name: string;
  businessName: string;
  businessCategory: string;
  callToAction: string;
  landingUrl: string | null;
  offerDetails?: string | null;
  targetZipCodes: string[];
  /** Admins and internal accounts only, and then no codes. */
  targetCountries?: TargetCountry[] | null;
  radiusMiles: number;
  dailyBudgetCents: number;
  /** 7 or 14 days; null = always on. */
  runDays?: 7 | 14 | null;
  targetAddress?: TargetAddress | null;
  audienceFilters?: AudienceFilters | null;
  realty?: Realty | null;
  // What shapes the FIRST ad, saved on the row before any ad is made. Same
  // rules as PUT /badges, /extras, /before-after; a problem refuses the create.
  badges?: { ids: BadgeId[]; licenseNumber?: string | null; attested: boolean } | null;
  categoryExtras?: CategoryExtras | null;
  beforeAfter?: { pairs: { beforeAssetId: string; afterAssetId: string }[]; attested: boolean } | null;
  /** "Find my business on Google": only the place_id is stored. */
  googlePlaceId?: string | null;
  /** "Show my Google rating in the ad" (fetched fresh when the ad is made). */
  showGoogleRating?: boolean;
  /** India pilot (IN accounts only; the API forces INR and the India floor, in paise). */
  currencyCode?: "INR";
  voiceLanguage?: "en-IN" | "hi" | "te" | null;
}) {
  return api<Campaign>("/campaigns", { method: "POST", body: JSON.stringify(input) });
}

/** Draft edits. 409 `campaign_is_live` once launched. */
export function updateCampaign(
  campaignId: string,
  input: Partial<{
    name: string;
    businessName: string;
    /** 409 `category_locked` once an ad was made or paid for; resets area, badges, extras. */
    businessCategory: string;
    callToAction: string;
    offerDetails: string | null;
    realty: Realty | null;
    audienceFilters: AudienceFilters | null;
    targetAddress: TargetAddress | null;
    radiusMiles: number;
    landingUrl: string | null;
    /** 400 `budget_below_minimum` under the currency's floor ($5/day USD). */
    dailyBudgetCents: number;
    /** 7 / 14 / null (always on). 409 `campaign_already_launched` after launch. */
    runDays: 7 | 14 | null;
    /** Landscaping "show my ad where my customers are" (before launch only). */
    targetZipCodes: string[];
  }>,
) {
  return api<Campaign>(`/campaigns/${campaignId}`, { method: "PATCH", body: JSON.stringify(input) });
}

/** A draft that never ran and was never paid for; 409 otherwise. */
export function deleteCampaign(campaignId: string) {
  return api<void>(`/campaigns/${campaignId}`, { method: "DELETE" });
}

/**
 * "Who should see it" and/or "When it shows", before or after launch
 * (PUT /campaigns/:id/targeting). A field left out is left alone.
 * After launch Google gets it first; 502 `google_ads_error` (with `detail`)
 * means Google refused and nothing changed.
 */
export function updateTargeting(
  campaignId: string,
  input: { audienceFilters?: AudienceFilters | null; adSchedule?: AdSchedule | null; scheduleMode?: "spread" },
) {
  return api<{ campaign: Campaign; appliedAtGoogle: boolean; changedAtGoogle?: boolean }>(
    `/campaigns/${campaignId}/targeting`,
    { method: "PUT", body: JSON.stringify(input) },
  );
}

/** One before & after pair (api lib/beforeAfter), with the photos' keys for thumbnails. */
export type BeforeAfterPair = { beforeAssetId: string; afterAssetId: string; beforeKey: string; afterKey: string };
export type BeforeAfterState = { allowed: boolean; pairs: BeforeAfterPair[]; attestedAt: string | null };

export function getBeforeAfter(campaignId: string) {
  return api<BeforeAfterState>(`/campaigns/${campaignId}/before-after`);
}

/** Saves the pairs (an empty list removes them). `attested` is required when any pair is sent. */
export function setBeforeAfter(
  campaignId: string,
  pairs: { beforeAssetId: string; afterAssetId: string }[],
  attested: boolean,
) {
  return api<BeforeAfterState>(`/campaigns/${campaignId}/before-after`, {
    method: "PUT",
    body: JSON.stringify({ pairs, attested }),
  });
}

/**
 * Saves the campaign's offer (and optionally its call to action) in any
 * status. Never touches Google: a live ad keeps what it launched with; the
 * next ad made uses this offer.
 */
export function setCampaignOffer(campaignId: string, body: { offerDetails: string; callToAction?: string }) {
  return api<{ campaign: Campaign; liveAdUnchanged: boolean; warnings: ClaimFlag[] }>(`/campaigns/${campaignId}/offer`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

// ---------------------------------------------------------------------------
// "Change my offer" (api lib/offerSwap, routes/offerChanges.ts, 2026-11-21):
// a cheap re-cut of the live ad with a new offer, swapped in at Google only
// after Google approves it; back to the regular ad on the end date.
// ---------------------------------------------------------------------------

export type OfferChangeStage =
  | "making"
  | "preview"
  | "waiting_payment"
  | "waiting_google"
  | "live"
  | "back_to_base"
  | "disapproved"
  | "failed"
  | "cancelled";

export type OfferChange = {
  id: string;
  offerText: string | null;
  callToAction: string | null;
  endsAt: string | null;
  endsAtInferred: boolean;
  source: "web" | "whatsapp";
  status: string;
  stage: OfferChangeStage;
  charge: "included" | "paid" | "exempt" | null;
  priceMinor: number;
  reviewPhrases: { phrase: string; reason: string }[];
  error: string | null;
  createdAt: string;
  /** When "Put it live" was pressed. Older APIs omit it. */
  confirmedAt?: string | null;
  /** 'slide' = their own video + an end slide; 'recut' = our ad re-cut. Older APIs omit it. */
  mode?: "recut" | "slide";
  /** The progress bar for making / publishing (null = no bar, e.g. Google's review). Older APIs omit it. */
  progress?: { startedAt: string; expectedSeconds: number } | null;
  liveAt: string | null;
  endedAt: string | null;
  creatives: { id: string; aspectRatio: "16:9" | "9:16"; renderStatus: string; videoUrl: string | null; thumbnailUrl: string | null }[];
};

export type OfferChangeQuote = {
  charge: "included" | "paid" | "exempt";
  amountMinor: number;
  currency: string;
  display: string;
  includedLeft: number;
  planIncludesChanges: boolean;
  available: boolean;
};

export type OfferChangeState = {
  eligible: boolean;
  refusal: { error: string; detail?: string } | null;
  /** 'recut' = our ad re-cut; 'slide' = their own video + an end slide (no new photo). Older APIs omit it. */
  mode?: "recut" | "slide" | null;
  quote: OfferChangeQuote;
  current: OfferChange | null;
  live: OfferChange | null;
  lastEnded: { id: string; offerText: string | null; endedAt: string | null } | null;
  lastProblem: { id: string; status: string; offerText: string | null; error: string | null } | null;
  hasBase: boolean;
  whatsappEnabled: boolean;
};

export function getOfferChanges(campaignId: string) {
  return api<OfferChangeState>(`/campaigns/${campaignId}/offer-changes`);
}

export function createOfferChange(
  campaignId: string,
  body: { offerText: string; endsOn?: string | null; photoAssetId?: string | null; attestation: Attestation },
) {
  return api<{ change: OfferChange; quote: OfferChangeQuote }>(`/campaigns/${campaignId}/offer-changes`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function confirmOfferChange(changeId: string) {
  return api<
    | { ok: true; status: "publishing"; charge: string }
    | { ok: true; status: "awaiting_payment"; charge: "paid"; checkoutUrl: string | null; provider: string; purchaseId: string; display: string }
  >(`/offer-changes/${changeId}/confirm`, { method: "POST" });
}

export function resumeOfferChangeCheckout(changeId: string) {
  return api<{ checkoutUrl: string | null; provider: string; purchaseId: string }>(`/offer-changes/${changeId}/checkout`, { method: "POST" });
}

/** The owner's in-flight and live offer changes, for the dashboard cards. */
export function listOfferChanges() {
  return api<{ changes: { id: string; campaignId: string; status: string; offerText: string | null; endsAt: string | null }[] }>("/offer-changes");
}

export function cancelOfferChange(changeId: string) {
  return api<{ ok: true }>(`/offer-changes/${changeId}/cancel`, { method: "POST" });
}

/** Category extras (api lib/categories/extras, migration 0040). */
export type ExtrasState = { available: (keyof CategoryExtras)[]; extras: CategoryExtras };

export function getExtras(campaignId: string) {
  return api<ExtrasState>(`/campaigns/${campaignId}/extras`);
}

/** Replaces the campaign's extras (an empty field means none). Never touches the running ad. */
export function setExtras(campaignId: string, extras: CategoryExtras) {
  return api<ExtrasState>(`/campaigns/${campaignId}/extras`, { method: "PUT", body: JSON.stringify(extras) });
}

/** Trust badges (api lib/categories/badges, migration 0039). */
export type BadgesState = {
  options: BadgeId[];
  selection: { ids: BadgeId[]; licenseNumber?: string | null };
  chips: string[];
  attestedAt: string | null;
};

export function getBadges(campaignId: string) {
  return api<BadgesState>(`/campaigns/${campaignId}/badges`);
}

/** Saves the ticked badges (an empty list removes them). `attested` is required when any is ticked. */
export function setBadges(campaignId: string, body: { ids: BadgeId[]; licenseNumber?: string | null; attested: boolean }) {
  return api<BadgesState>(`/campaigns/${campaignId}/badges`, { method: "PUT", body: JSON.stringify(body) });
}

/** One-click SiteVault website for a campaign with no website. */
export function createWebsite(
  campaignId: string,
  input: { phone: string; city: string; hours?: string; slug?: string; attest: true; placeId?: string },
) {
  // With the $10 website fee: siteUrl null, pendingSite + a checkout to send them to.
  return api<{
    campaign: Campaign;
    siteUrl: string | null;
    editUrl: string;
    pendingSite?: PendingSite;
    checkout?: { redirectUrl: string | null } | null;
  }>(`/campaigns/${campaignId}/website`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * "Make me a website" with SiteVault's full builder: stores the campaign's
 * pre-fill on SiteVault and returns the iframe's one-time (60 s) link.
 * 409/502 `website_builder_unavailable` = use the quick form instead.
 */
export function startWebsiteBuilder(campaignId: string) {
  return api<{ builderUrl: string; draftId: string; websiteFee: string | null }>(`/campaigns/${campaignId}/website/builder`, { method: "POST" });
}

/** The embedded builder made the site: the API checks it with SiteVault, then records it (and opens the $10 checkout). */
export function websiteBuilderCreated(campaignId: string, input: { draftId: string; slug?: string }) {
  return api<{
    campaign: Campaign;
    siteUrl: string | null;
    editUrl: string;
    pendingSite?: PendingSite;
    checkout?: { redirectUrl: string | null } | null;
  }>(`/campaigns/${campaignId}/website/builder/created`, { method: "POST", body: JSON.stringify(input) });
}

/** A made but unpaid SiteVault site ($10 website fee). paid = waiting for SiteVault to publish it. */
export type PendingSite = { siteUrl: string; paid: boolean; display: string | null };

/** A new checkout for the campaign's unpaid website. */
export function websiteCheckout(campaignId: string) {
  return api<{ checkout: { redirectUrl: string | null } }>(`/campaigns/${campaignId}/website/checkout`, { method: "POST" });
}

/** The site link and its private SiteVault edit link (owner only). */
/** Is the campaign's website actually up (SiteVault live and the page loads)? */
export type SiteLinkState = "live" | "loading" | "unpublished" | "paused" | "not_found" | "unknown";
export const websiteReady = (campaignId: string) => api<{ ready: boolean; state?: SiteLinkState }>(`/campaigns/${campaignId}/website/ready`);

export function getWebsite(campaignId: string) {
  // `campaign` is present when the site was renamed and the link was updated.
  return api<{
    siteUrl: string | null;
    editUrl: string | null;
    campaign?: Campaign;
    /** The account already has a SiteVault site (one per business): offer to reuse it. */
    accountSite?: { siteUrl: string; state?: string | null };
    /** REAL admins (test mode or not): may delete the account's site and make a new one. */
    adminCanDelete?: boolean;
    /** Admins outside test mode may also make another site without deleting. */
    adminCanMakeAnother?: boolean;
    /** Made but not paid for yet ($10 website fee). */
    pendingSite?: PendingSite;
    /** What "Make me a website" costs; null = free. Present only while there is no website. */
    websiteFee?: string | null;
    /** Offer combo: the latest paid website offer and whether it reached the site. */
    siteOffer?: { outcome: "updated" | "pending" | "retrying" | "failed"; offer: string | null } | null;
  }>(`/campaigns/${campaignId}/website`);
}

/** Use the account's existing SiteVault website for this campaign. */
export function linkExistingWebsite(campaignId: string) {
  return api<{ campaign: Campaign; siteUrl: string }>(`/campaigns/${campaignId}/website/use-existing`, { method: "POST" });
}

/** Admin only: delete the account's website for good (SiteVault + every link here), to make a new one. */
export function deleteAccountWebsite(campaignId: string, siteUrl: string) {
  return api<{ deleted: boolean; slug: string; unlinkedCampaigns: number }>(`/campaigns/${campaignId}/website/account-site/delete`, {
    method: "POST",
    body: JSON.stringify({ siteUrl }),
  });
}

export function generateCreatives(
  campaignId: string,
  input: {
    assetIds: string[];
    aspectRatios: ("16:9" | "9:16")[];
    peopleAssetIds?: string[];
    portraitAssetId?: string | null;
    attestation: Attestation;
  },
) {
  return api<{ creatives: Creative[] }>(`/campaigns/${campaignId}/creatives/generate`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// --- Keep it running: the paid new ad ---------------------------------------
// Subscribers on Keep it running pay per ad. The wizard orders and pays; the
// campaign page spends the paid order once the payment webhook lands.
export type NewAdStatus = {
  required: boolean;
  display: string | null;
  freeLaunchOffer: boolean;
  /** Redos left on the made ad; null when not metered (admin). */
  redosLeft: number | null;
  order: { id: string; status: string; amountMinor: number; currency: string } | null;
  /**
   * Offer combo: "Also put this offer on my website", when the campaign's
   * link is a SiteVault site with an offer and SiteVault answered. null = hide.
   */
  siteOffer: {
    offered: "paid" | "credit" | "free";
    offer: string;
    credits: number | null;
    addonDisplay: string | null;
  } | null;
};
/** Admins / at_cost: put the campaign's offer on its SiteVault site, free. */
export const pushFreeSiteOffer = (campaignId: string) =>
  api<{ purchaseId: string; pushed: boolean }>(`/campaigns/${campaignId}/site-offer`, { method: "POST" });
/** "Make it again": a new version from the same photos, replacing the current one. */
export const redoAd = (campaignId: string, attestation: Attestation) =>
  api<{ creatives: Creative[] }>(`/campaigns/${campaignId}/creatives/redo`, {
    method: "POST",
    body: JSON.stringify({ attestation }),
  });
export const getNewAdQuote = () =>
  api<{ required: boolean; display?: string; freeLaunchOffer?: boolean }>("/new-ad/quote");
export const getNewAdStatus = (campaignId: string) => api<NewAdStatus>(`/campaigns/${campaignId}/new-ad`);
export const orderNewAd = (
  campaignId: string,
  input: {
    assetIds?: string[];
    aspectRatios?: ("16:9" | "9:16")[];
    peopleAssetIds?: string[];
    portraitAssetId?: string | null;
    /** Offer combo: also put the campaign's offer on its SiteVault site. */
    siteOffer?: boolean;
    /** Refused (400 attestation_required) before any checkout without it. */
    attestation: Attestation;
  },
) =>
  api<{ purchaseId: string; checkout: { provider: string; redirectUrl: string | null } }>(
    `/campaigns/${campaignId}/new-ad/order`,
    { method: "POST", body: JSON.stringify(input) },
  );
export const generatePaidNewAd = (purchaseId: string) =>
  api<{ creatives?: Creative[]; alreadyGenerated?: boolean }>(`/new-ad/orders/${purchaseId}/generate`, {
    method: "POST",
  });

export function launchCampaign(campaignId: string, adAccountId: string, attestation: Attestation, videoOnWebsite?: boolean, validateOnly?: boolean) {
  return api<{
    campaign: Campaign;
    countriesTargeted?: TargetCountry[];
  zipCodesRequested: number;
    zipCodesTargeted: number;
    /** Real estate: radius around the listing; null for ZIP campaigns. */
    radiusMilesAroundAddress: number | null;
    audienceFiltersApplied: number;
    note: string;
    /** A test customer's launch is always a dry run: nothing went live. */
    validateOnly?: boolean;
    testCustomer?: boolean;
  }>(`/campaigns/${campaignId}/launch`, {
    method: "POST",
    body: JSON.stringify({ adAccountId, videoOnWebsite, attestation, validateOnly }),
  });
}

// Meta (Facebook + Instagram) ads: internal products only (admins, and internal
// accounts in META_ADS_MODE=internal). Ordinary customers always get
// enabled:false (api/src/lib/metaAds). Internal viewers send for approval; admins
// validate / create the draft / go live.
export type MetaIssue = { code: string; detail: string };
export type MetaValidation = {
  ok: boolean;
  issues: MetaIssue[];
  housing: boolean;
  hasVideo: boolean;
  metaCheck: "passed" | "skipped" | "failed";
  metaDetail?: string;
};
export type MetaDisplayState =
  | "not_started"
  | "pending_approval"
  | "approval_rejected"
  | "approved_setting_up"
  | "waiting_review"
  | "live"
  | "paused"
  | "rejected"
  | "account_problem"
  | "failed";
export type MetaCampaignState = {
  campaignId: string;
  status: "drafting" | "paused" | "live" | "failed" | null;
  ids: { campaign: string | null; adSet: string | null; ad: string | null };
  adAccountId: string | null;
  error: string | null;
  launchedAt: string | null;
  approval: { status: "pending_approval" | "approved" | "rejected" | null; reason: string | null };
  display: { state: MetaDisplayState; label: string; reason: string | null };
  billing: "internal";
  metrics: {
    totals: { impressions: number; reach: number; linkClicks: number; spendMicros: number };
    days: { date: string; impressions: number; reach: number; linkClicks: number; spendMicros: number }[];
  };
};

export const metaAdsStatus = () =>
  api<{ enabled: boolean; mode?: "admin" | "internal" | "allowlist"; allowed?: boolean; admin?: boolean; configured?: boolean }>("/meta-ads/status");
export const getCampaignMeta = (campaignId: string) =>
  api<MetaCampaignState>(`/campaigns/${campaignId}/meta`);
export const validateCampaignMeta = (campaignId: string) =>
  api<MetaValidation>(`/campaigns/${campaignId}/meta/validate`, { method: "POST" });
export const draftCampaignMeta = (campaignId: string) =>
  api<{ status: string }>(`/campaigns/${campaignId}/meta/draft`, { method: "POST" });
export const goLiveCampaignMeta = (campaignId: string) =>
  api<{ status: string }>(`/campaigns/${campaignId}/meta/go-live`, {
    method: "POST",
    body: JSON.stringify({ confirm: true }),
  });
export const pauseCampaignMeta = (campaignId: string) =>
  api<{ status: string }>(`/campaigns/${campaignId}/meta/pause`, { method: "POST" });
export const requestCampaignMetaApproval = (campaignId: string) =>
  api<{ approval: { status: string } }>(`/campaigns/${campaignId}/meta/request-approval`, { method: "POST" });

export type MetaApprovalItem = {
  id: string;
  name: string;
  businessName: string;
  owner: string;
  dailyBudgetCents: number;
  currencyCode: string;
  approvalStatus: string | null;
  approvalReason: string | null;
  requestedAt: string | null;
  metaStatus: string | null;
  metaError: string | null;
};
export const listMetaApprovals = (status: "pending" | "needs_draft" | "rejected" | "all" = "pending") =>
  api<{ approvals: MetaApprovalItem[] }>(`/admin/meta-approvals?status=${status}`);
export const decideMetaApproval = (
  campaignId: string,
  body: { decision: "approve"; goLive?: boolean } | { decision: "reject"; reason: string },
) => api<{ status: string | null }>(`/admin/meta-approvals/${campaignId}`, { method: "POST", body: JSON.stringify(body) });

export type MetaPoolAccount = {
  adAccountId: string;
  pageId: string | null;
  instagramActorId: string | null;
  status: "active" | "paused" | "disabled";
  dailySpendCapCents: number;
  usedCents: number;
  headroomCents: number;
  notes: string | null;
  source: "pool" | "env";
};
export const listMetaAdAccounts = () => api<{ fallbackToEnv: boolean; accounts: MetaPoolAccount[] }>("/admin/meta-ad-accounts");
export const addMetaAdAccount = (body: { adAccountId: string; pageId?: string; dailySpendCapCents?: number; notes?: string }) =>
  api<MetaPoolAccount>("/admin/meta-ad-accounts", { method: "POST", body: JSON.stringify(body) });
export const updateMetaAdAccount = (adAccountId: string, body: { status?: "active" | "paused" | "disabled"; dailySpendCapCents?: number }) =>
  api<MetaPoolAccount>(`/admin/meta-ad-accounts/${adAccountId}`, { method: "PATCH", body: JSON.stringify(body) });

export const retryCreative = (creativeId: string) =>
  api<{ ok: true }>(`/creatives/${creativeId}/retry`, { method: "POST" });

export const creativeDownloadUrl = (key: string) =>
  api<{ url: string }>("/creatives/download-url", {
    method: "POST",
    body: JSON.stringify({ key }),
  });

export const assetDownloadUrl = (key: string) =>
  api<{ url: string }>("/assets/presign-download", {
    method: "POST",
    body: JSON.stringify({ key }),
  });

export const googleAuthorizeUrl = () =>
  api<{ url: string }>("/ad-accounts/google/authorize-url");

export const disconnectAdAccount = (id: string) =>
  api<void>(`/ad-accounts/${id}`, { method: "DELETE" });

// YouTube. Publishing to the org channel is the default and needs none of
// these — they exist for the advertiser who wants their ads on their own
// channel instead.
export const getYouTubeChannel = () => api<YouTubeChannelStatus>("/youtube/channel");

export const youtubeAuthorizeUrl = () => api<{ url: string }>("/youtube/authorize-url");

export const disconnectYouTubeChannel = () =>
  api<void>("/youtube/channel", { method: "DELETE" });

// Retries one creative's upload. The path out of a failed publish, and what
// makes a creative rendered before any channel existed usable later.
export const retryYouTubeUpload = (creativeId: string) =>
  api<{ queued: boolean }>(`/creatives/${creativeId}/youtube-upload`, { method: "POST" });

// Queues every rendered creative that never reached YouTube. For the advertiser
// who connects their own channel after the fact — published ads stay where they
// are, because YouTube has no concept of moving a video between channels.
export const backfillYouTubeUploads = () =>
  api<{ queued: number; creativeIds: string[] }>("/youtube/backfill", { method: "POST" });

// Two steps: ask the API for a presigned PUT, then upload straight to R2. The
// file never passes through the API, which is what keeps a 10MB storefront
// photo from occupying a Fastify worker for the length of a phone's upload.
// Phone photos are 3–12 MB at 4000+ px. The ad never needs more than ~2000 px
// (the video is 1080 wide), and the script writer (Claude, which looks at the
// photos) refuses images over 5 MB. So photos are re-encoded in the browser
// to at most 2048 px on the long edge, JPEG 0.88 (EXIF rotation applied).
// Anything that can't be decoded here is uploaded as it is.
const MAX_PHOTO_EDGE = 2048;
async function shrinkPhoto(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || typeof createImageBitmap !== "function") return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= 2_500_000) {
      bmp.close();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff"; // a transparent PNG would otherwise turn black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.88));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export async function uploadAsset(original: File, kind: "photo" | "logo" = "photo"): Promise<Asset> {
  const file = kind === "photo" ? await shrinkPhoto(original) : original;
  const { key, uploadUrl } = await api<{ key: string; uploadUrl: string }>(
    "/assets/presign-upload",
    { method: "POST", body: JSON.stringify({ contentType: file.type, kind }) },
  );

  const put = await fetch(uploadUrl, {
    method: "PUT",
    // Must match the content type pinned into the signature, or R2 rejects it.
    headers: { "content-type": file.type },
    body: file,
  });
  if (!put.ok) throw new ApiError(put.status, "upload_failed");

  return api<Asset>("/assets", {
    method: "POST",
    body: JSON.stringify({
      key,
      contentType: file.type,
      kind,
      sizeBytes: file.size,
      originalFilename: file.name,
    }),
  });
}

// Width, height and length of a local video file, read by the browser.
function readVideoMeta(file: File): Promise<{ width: number; height: number; durationSeconds: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      resolve({ width: v.videoWidth, height: v.videoHeight, durationSeconds: v.duration });
      URL.revokeObjectURL(url);
    };
    v.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("unreadable"));
    };
    v.src = url;
  });
}

// Upload a finished MP4 as a creative of this campaign. A customer's upload
// waits for AdVault's review before it is published or launched; an admin's is
// approved on upload. Same three steps as uploadAsset: presign, PUT straight
// to R2, confirm (with the rights attestation).
export async function uploadCreativeVideo(
  campaignId: string,
  file: File,
  limits: { minSeconds: number; maxSeconds: number },
  /** The two ticks (api lib/compliance); the confirm step refuses without them. */
  attestation: Attestation,
  /** Only this shape (the second upload: their other-shape version). */
  onlyAspect?: "16:9" | "9:16",
): Promise<Creative> {
  if (file.type !== "video/mp4") throw new Error("not_mp4");
  if (file.size > 200 * 1024 * 1024) throw new Error("too_large");
  const meta = await readVideoMeta(file);
  if (onlyAspect) {
    // Same 2% tolerance as api/src/lib/uploads/policy.ts.
    const target = onlyAspect === "16:9" ? 16 / 9 : 9 / 16;
    if (Math.abs(meta.width / meta.height - target) / target > 0.02) throw new Error("wrong_shape");
  }
  // Same limits the API enforces, checked first so a bad file isn't uploaded.
  if (meta.durationSeconds < limits.minSeconds) throw new Error("too_short");
  if (meta.durationSeconds > limits.maxSeconds) throw new Error("too_long");
  const { creativeId, uploadUrl, contentType } = await api<{ creativeId: string; uploadUrl: string; contentType: string }>(
    `/campaigns/${campaignId}/creatives/upload-url`,
    { method: "POST", body: JSON.stringify(meta) },
  );
  const put = await fetch(uploadUrl, { method: "PUT", headers: { "content-type": contentType }, body: file });
  if (!put.ok) throw new ApiError(put.status, "upload_failed");
  return api<Creative>(`/campaigns/${campaignId}/creatives/upload`, {
    method: "POST",
    body: JSON.stringify({ ...meta, creativeId, rightsAttested: true, attestation }),
  });
}

// The money lock for our own ads (api lib/spendApproval): one exact total,
// approved by an admin, that Google then holds for the whole campaign.
export type SpendApproval = {
  needed: boolean;
  /** Daily budget x days; null until the days are chosen. */
  totalMinor: number | null;
  runDays: number | null;
  currencyCode: string;
  state:
    | "approved"
    | "run_length_required"
    | "spend_approval_required"
    | "spend_approval_pending"
    | "spend_approval_rejected"
    | "spend_total_changed";
  detail: string | null;
  reason: string | null;
  /** What Google was given at launch. */
  capMinor: number | null;
};
export type SpendApprovalItem = {
  id: string;
  name: string;
  businessName: string;
  owner: string;
  dailyBudgetCents: number;
  runDays: number;
  totalMinor: number;
  currencyCode: string;
  targetCountries: TargetCountry[] | null;
  zipCount: number;
  landingUrl: string | null;
  requestedAt: string | null;
  changed: boolean;
};
export const getSpendApproval = (campaignId: string) => api<SpendApproval>(`/campaigns/${campaignId}/spend-approval`);
export const requestSpendApproval = (campaignId: string, totalMinor: number) =>
  api<{ status: string }>(`/campaigns/${campaignId}/spend-approval`, { method: "POST", body: JSON.stringify({ totalMinor }) });
export const listSpendApprovals = () => api<{ approvals: SpendApprovalItem[] }>("/admin/spend-approvals");
export const decideSpendApproval = (
  campaignId: string,
  body: { decision: "approve"; totalMinor: number } | { decision: "reject"; reason: string },
) => api<{ status: string }>(`/admin/spend-approvals/${campaignId}`, { method: "POST", body: JSON.stringify(body) });

/** "Use a video already on YouTube": the ad runs that video; nothing is uploaded. */
export const linkYoutubeVideo = (campaignId: string, url: string, attestation: Attestation) =>
  api<Creative>(`/campaigns/${campaignId}/creatives/youtube`, {
    method: "POST",
    body: JSON.stringify({ url, rightsAttested: true, attestation }),
  });

// Remove an uploaded video from a campaign that is not live.
export const removeUploadedCreative = (creativeId: string) =>
  api<void>(`/creatives/${creativeId}`, { method: "DELETE" });

// --- admin: uploaded-video review --------------------------------------------

export type VideoReview = {
  creativeId: string;
  campaignId: string;
  campaignName: string;
  businessName: string;
  landingUrl: string | null;
  campaignStatus: CampaignStatus;
  ownerEmail: string;
  aspectRatio: "16:9" | "9:16";
  durationSeconds: number | null;
  sizeBytes: number | null;
  reviewStatus: VideoReviewStatus;
  reviewedAt: string | null;
  reviewReason: string | null;
  rightsAttestedAt: string | null;
  rightsAttestedBy: string | null;
  createdAt: string;
  /** Ten-minute playback link; null for a video used by its YouTube link. */
  videoUrl: string | null;
  youtubeVideoId?: string | null;
};

export const listVideoReviews = (status: VideoReviewStatus = "pending_review") =>
  api<{ status: VideoReviewStatus; videos: VideoReview[] }>(`/admin/video-reviews?status=${status}`);

export const decideVideoReview = (
  creativeId: string,
  input: { decision: "approve" } | { decision: "reject"; reason: string },
) => api<Creative>(`/admin/video-reviews/${creativeId}`, { method: "POST", body: JSON.stringify(input) });

// --- admins --------------------------------------------------------------

export type AdminUser = {
  id: string;
  email: string;
  displayName: string | null;
  businessName: string | null;
  role: "advertiser" | "admin";
  signupApp: "advault" | "sitevault";
  isInternal?: boolean;
  internalLabel?: string | null;
  /** Marked as test (0046): left out of real customers / revenue, keeps its login. */
  markedTest?: boolean;
  createdAt: string;
};

export const listAdminUsers = (q = "") =>
  api<{ users: AdminUser[] }>(`/admin/users${q ? `?q=${encodeURIComponent(q)}` : ""}`);

export const setUserRole = (id: string, role: AdminUser["role"]) =>
  api<{ user: AdminUser }>(`/admin/users/${id}/role`, { method: "POST", body: JSON.stringify({ role }) });

/** 3PandaLabs' own accounts (0032): full price, left out of revenue. */
export const listInternalAccounts = () => api<{ users: AdminUser[] }>("/admin/internal-accounts");

export const setInternalAccount = (email: string, internal: boolean, label?: string) =>
  api<{ user: AdminUser }>("/admin/internal-accounts", {
    method: "POST",
    body: JSON.stringify({ email, internal, ...(label ? { label } : {}) }),
  });

/** Accounts marked as test (0046): keep their login and launches, left out of customer numbers. */
export const listTestAccounts = () => api<{ users: AdminUser[] }>("/admin/test-accounts");

export const setTestAccount = (email: string, test: boolean) =>
  api<{ user: AdminUser }>("/admin/test-accounts", { method: "POST", body: JSON.stringify({ email, test }) });

// --- billing ---------------------------------------------------------------

export type LedgerEntry = {
  id: string;
  type: "topup" | "spend" | "fee" | "refund" | "adjustment";
  amountMinor: number;
  currencyCode: string;
  description: string | null;
  campaignId: string | null;
  createdAt: string;
};

export type Wallet = {
  balanceMinor: number;
  currencyCode: "INR" | "USD";
  display: string;
  /**
   * The budget picture for the banners (live, platform-funded campaigns).
   * idle = nothing running; low = under max(2 days, $10); protecting = an ad
   * is paused for funds while money is left (under Google's 2x headroom);
   * empty = the balance is gone.
   */
  budget?: {
    state: "idle" | "ok" | "low" | "protecting" | "empty";
    daysLeft: number | null;
    liveDailyMinor: number;
    liveCampaignIds: string[];
    pausedForFunds: { id: string; name: string }[];
  };
  entries: LedgerEntry[];
};

export const getWallet = () => api<Wallet>("/wallet");

/** `campaignId`: checkout returns to that campaign page instead of the wallet. */
export function topUp(amountMinor: number, campaignId?: string) {
  return api<{
    paymentId: string;
    provider: "razorpay" | "stripe" | "manual";
    redirectUrl: string | null;
    clientPayload: Record<string, unknown>;
  }>("/wallet/topup", { method: "POST", body: JSON.stringify({ amountMinor, ...(campaignId ? { campaignId } : {}) }) });
}

// Creates the managed (MCC) child account.
//
// `billingMode` is required whenever the deployment offers both — the API
// refuses to guess, because defaulting would silently put an advertiser on
// AdVault's credit card. Call billingOptions() first.
// `campaignId` is the campaign that prompted setup; its budget sizes the first
// spending limit on the customer's card (platform billing).
export const provisionManagedAccount = (billingMode?: BillingMode, campaignId?: string) =>
  api<AdAccount & { invitationSent?: boolean; billingWarning?: string; billingDetail?: string }>(
    "/ad-accounts/managed",
    {
      method: "POST",
      body: JSON.stringify({
        ...(billingMode ? { billingMode } : {}),
        ...(campaignId ? { campaignId } : {}),
      }),
    },
  );

/**
 * A platform-billed account waiting for 3PandaLabs to add its card in Google
 * Ads. The customer has nothing to do; launch unlocks on its own.
 */
export function isAwaitingPlatformSetup(a: AdAccount): boolean {
  return a.isManaged && a.billingMode === "platform" && a.billingLinkStatus === "pending";
}

export const billingOptions = () => api<BillingOptions>("/ad-accounts/billing-options");

// Polled while the advertiser is off in Google accepting the invitation and
// entering a card. Stop when `polling` goes false.
export const adAccountBillingStatus = (id: string) =>
  api<BillingStatus>(`/ad-accounts/${id}/billing-status`);

export const resendBillingInvite = (id: string) =>
  api<AdAccount & { invitationSent: boolean }>(`/ad-accounts/${id}/billing/resend-invite`, {
    method: "POST",
  });

export const setBillingMode = (id: string, billingMode: BillingMode) =>
  api<AdAccount & { invitationSent?: boolean }>(`/ad-accounts/${id}/billing-mode`, {
    method: "POST",
    body: JSON.stringify({ billingMode }),
  });

export type PricingEstimate = {
  currency: "INR" | "USD";
  adBudgetMinor: number;
  /** The recurring platform fee. There is no one-off charge any more. */
  monthlyFeeMinor: number;
  monthlyTotalMinor: number;
  reach: { low: number; high: number };
  display: { adBudget: string; monthlyTotal: string };
};

export type Plan = {
  key: string;
  line: "offer" | "managed" | "evergreen";
  label: string;
  blurb: string;
  currency: "INR" | "USD";
  monthlyFeeMinor: number;
  includedCreativesPerMonth: number;
  suggestedAdBudgetMinor: number;
  minDailyBudgetMinor: number;
  display: { monthlyFee: string; allIn: string };
  reach: { low: number; high: number } | null;
};

export function listPlans(currency: string) {
  // testMode: the signed-in admin is testing as a customer; plan fees are the test price.
  return api<{ currency: string; plans: Plan[]; testMode?: boolean }>(`/plans?currency=${encodeURIComponent(currency)}`);
}

export type SubscriptionView = {
  subscription: {
    id: string;
    planKey: string;
    line: "offer" | "managed" | "evergreen";
    status: string;
    amountMinor: number;
    currencyCode: string;
    display: string;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    pastDue: boolean;
    /** The included first month: nothing is charged until this date. */
    includedUntil?: string | null;
    /** The chosen monthly ad budget, recharged automatically ("from $55 a month", min 3500); 0 or absent when Google bills the customer's own card. */
    budgetRechargeMinor?: number;
  } | null;
  entitled: boolean;
  /** The plan follows the running ad (2026-11-19). */
  plan?: { firstMonthAvailable: boolean; adRunning: boolean; choice?: PlanChoice };
  invoices?: {
    id: string;
    amountMinor: number;
    currencyCode: string;
    periodStart: string;
    periodEnd: string;
    status: string;
    paidAt: string | null;
  }[];
};

export function getSubscription() {
  return api<SubscriptionView>("/subscription");
}

/** "Keep it running" (monthly, recommended) or "Just this once" (no plan, no recharge). */
export type PlanChoice = "monthly" | "once";

/**
 * Starts Keep it running. `adBudgetCents` = the chosen MONTHLY ad budget
 * (whole dollars, min $35), recharged with every paid month.
 */
export function subscribe(planKey: string, campaignId?: string, adBudgetCents?: number) {
  return api<{
    subscriptionId: string;
    invoiceId: string;
    firstMonthIncluded?: boolean;
    chargedTodayMinor?: number;
    renewalMinor?: number;
    renewsOn?: string | null;
    provider: string;
    redirectUrl: string | null;
    clientPayload: Record<string, unknown>;
  }>("/subscription", {
    method: "POST",
    body: JSON.stringify({
      planKey,
      ...(campaignId ? { campaignId } : {}),
      ...(adBudgetCents ? { adBudgetMinor: adBudgetCents } : {}),
    }),
  });
}

/**
 * "Just this once" / "Stop renewing" ('once': a live plan stops at the end of
 * its paid period, the ad runs on its budget) or "Keep it running"
 * ('monthly': takes a stop back, or checkoutRequired -> subscribe()).
 */
export function setPlanChoice(choice: PlanChoice) {
  return api<{ choice: PlanChoice; checkoutRequired: boolean; renews: boolean; servesUntil: string | null }>(
    "/subscription/choice",
    { method: "PUT", body: JSON.stringify({ choice }) },
  );
}

/** Changes the monthly ad budget from the next monthly payment (nothing charged now). */
export function setMonthlyAdBudget(amountCents: number) {
  return api<{ ok: true; budgetRechargeMinor: number; effectiveFrom: string | null; testMode: boolean }>(
    "/subscription/ad-budget",
    { method: "PUT", body: JSON.stringify({ amountMinor: amountCents }) },
  );
}

/** "Pause anytime: no fee while paused." Pausing the last running ad stops the plan at period end. */
export function pauseCampaign(campaignId: string) {
  return api<{ campaign: Campaign }>(`/campaigns/${campaignId}/pause`, { method: "POST" });
}

/**
 * Restarts a paused ad. ApiError 402 plan_required (body.firstMonthIncluded)
 * when the plan must be (re)started through checkout; 402 insufficient_funds
 * when the ad budget can't cover it.
 */
export function resumeCampaign(campaignId: string) {
  return api<{ campaign: Campaign; planRestarted?: boolean }>(`/campaigns/${campaignId}/resume`, { method: "POST" });
}

export type DeletionPreview = {
  liveCampaigns: number;
  activePlan: boolean;
  walletBalanceMinor: number;
  currencyCode: string;
};

export function getDeletionPreview() {
  return api<DeletionPreview>("/auth/me/deletion");
}

/** 204 on success; ApiError 403 "wrong_password". */
export function deleteAccount(password: string) {
  return api<void>("/auth/me/delete", { method: "POST", body: JSON.stringify({ password }) });
}

export function cancelSubscription(immediate = false) {
  return api<{ status: string; cancelAtPeriodEnd: boolean; servesUntil: string | null }>(
    "/subscription/cancel",
    { method: "POST", body: JSON.stringify({ immediate }) },
  );
}

export type OfferCycle = {
  id: string;
  periodMonth: string;
  status: "pending" | "prompted" | "answered" | "previewed" | "approved" | "skipped";
  offerText: string | null;
  offerExpiresAt: string | null;
};

export function currentOffer() {
  return api<{ cycle: OfferCycle | null; whatsappEnabled: boolean }>("/offers/current");
}

export function submitOffer(offerText: string, expiresAt?: string) {
  return api<{ cycleId: string; offerText: string; expiresAt: string; expiryInferred: boolean }>(
    "/offers/current",
    { method: "POST", body: JSON.stringify({ offerText, expiresAt }) },
  );
}

export function approveOffer(cycleId: string) {
  return api<{ status: string; expiresAt: string | null }>(`/offers/${cycleId}/approve`, {
    method: "POST",
  });
}

export function pricingEstimate(currency: string, adBudgetMinor: number, atCost = false) {
  const q = new URLSearchParams({
    currency,
    adBudgetMinor: String(adBudgetMinor),
    marginMode: atCost ? "at_cost" : "standard",
  });
  return api<PricingEstimate>(`/pricing/estimate?${q}`);
}

// --- Cinematic add-on -------------------------------------------------------
//
// A one-off purchase, not a subscription. `available` reflects whether the
// deployment has a text-to-video provider configured at all — the UI must
// respect it rather than letting someone pay for something that cannot be
// produced, because there is deliberately no cheaper fallback on this path.

export type AddOn = {
  key: string;
  sku: "cinematic";
  label: string;
  blurb: string;
  currency: "INR" | "USD";
  priceMinor: number;
  firstPurchasePriceMinor: number;
  generatedSeconds: number;
  totalSeconds: number;
  display: { price: string; firstPurchasePrice: string };
  available: boolean;
};

export function listAddOns(currency: string) {
  return api<AddOn[]>(`/add-ons?currency=${encodeURIComponent(currency)}`);
}

export type CinematicQuote = {
  addOnKey: string;
  currency: "INR" | "USD";
  amountMinor: number;
  listPriceMinor: number;
  isFirstPurchase: boolean;
  generatedSeconds: number;
  totalSeconds: number;
  available: boolean;
  display: { amount: string; listPrice: string };
  /** Unspent 3-pack credits; while > 0 an order costs nothing more. */
  creditsLeft: number;
  /** The 3-pack offer, or null where it isn't sold. */
  pack: { addOnKey: string; credits: number; priceMinor: number; display: { price: string; each: string } } | null;
};

export function cinematicQuote() {
  return api<CinematicQuote>("/cinematic/quote");
}

export function buyCinematicPack() {
  return api<{
    purchase: { id: string };
    checkout: { provider: string; redirectUrl: string | null; clientPayload: Record<string, unknown> | null };
  }>("/cinematic/packs", { method: "POST" });
}

export type PurchaseStatus =
  | "pending"
  | "paid"
  | "producing"
  | "delivered"
  | "failed"
  | "refunded"
  | "cancelled";

export type CinematicOrder = {
  id: string;
  addOnKey: string;
  sku: string;
  campaignId: string | null;
  currency: "INR" | "USD";
  amountMinor: number;
  display: { amount: string };
  status: PurchaseStatus;
  attempts: number;
  // Surfaced deliberately. When someone has paid and has no ad, hiding the
  // reason from them is the wrong default.
  lastError: string | null;
  paidAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
};

export function listCinematicOrders() {
  return api<CinematicOrder[]>("/cinematic/orders");
}

export function getCinematicOrder(purchaseId: string) {
  return api<CinematicOrder>(`/cinematic/orders/${purchaseId}`);
}

export function orderCinematic(input: {
  campaignId: string;
  description: string;
  aspectRatio: "16:9" | "9:16";
}) {
  return api<{
    purchase: CinematicOrder;
    checkout: {
      provider: string;
      redirectUrl: string | null;
      clientPayload: Record<string, unknown>;
    };
  }>("/cinematic/orders", { method: "POST", body: JSON.stringify(input) });
}

/**
 * "Your website": the account's SiteVault website and a one-time (60 s) URL
 * that opens SiteVault's editor, signed in, inside /dashboard/website.
 * editorUrl null = nothing to edit here (no site, or one built on SiteVault).
 * Fetch a fresh one each time the frame loads: it works once.
 */
export function getWebsiteEditor() {
  return api<{
    site: { slug: string; siteUrl: string; live: boolean; madeHere: boolean } | null;
    editorUrl: string | null;
  }>("/website/editor");
}

// ---------------------------------------------------------------------------
// Leads inbox (api routes/leads.ts): quote / call-back / booking requests from
// the owner's SiteVault website.

export type LeadKind = "quote" | "callback" | "booking";
export type LeadStatus = "new" | "requested" | "contacted" | "confirmed" | "declined" | "done";
export type Lead = {
  id: string;
  kind: LeadKind;
  status: LeadStatus;
  siteSlug: string;
  name: string;
  phone: string;
  email: string | null;
  message: string | null;
  bestTime: string | null;
  photoUrls: string[];
  booking: { service: string; durationMin: number; start: string; end: string; timezone: string } | null;
  source: { referrerHost?: string; utmSource?: string; utmCampaign?: string } | null;
  campaignId: string | null;
  reviewRequestedAt: string | null;
  createdAt: string;
};

export function listLeads(filters: { kind?: LeadKind; status?: LeadStatus } = {}) {
  const q = new URLSearchParams();
  if (filters.kind) q.set("kind", filters.kind);
  if (filters.status) q.set("status", filters.status);
  const qs = q.toString();
  return api<{ leads: Lead[]; newCount: number }>(`/leads${qs ? `?${qs}` : ""}`);
}
export const getNewLeadCount = () => api<{ new: number }>("/leads/count");
export const setLeadStatus = (id: string, status: LeadStatus) =>
  api<{ lead: Lead }>(`/leads/${id}/status`, { method: "POST", body: JSON.stringify({ status }) });
export const getLeadReviewLinks = () => api<{ links: Record<string, string | null> }>("/leads/review-links");
export const requestLeadReview = (id: string) => api<void>(`/leads/${id}/review-request`, { method: "POST" });

/** The signed Confirm / Decline link in a booking email (no sign-in needed). */
export type LeadLinkPreview = { action: "confirm" | "decline"; status: LeadStatus; name: string; service: string | null; when: string | null };
export const previewLeadLink = (token: string) =>
  api<LeadLinkPreview>("/leads/link", { method: "POST", body: JSON.stringify({ token }) });
export const applyLeadLink = (token: string) =>
  api<{ status: LeadStatus }>("/leads/link/apply", { method: "POST", body: JSON.stringify({ token }) });

// ---------------------------------------------------------------------------
// "Find my business on Google" (api routes/places.ts). Optional: hidden when
// the API has no Places key (enabled: false, or an older API).

export type PlaceCandidate = { placeId: string; name: string; address: string };
export type PlaceDetails = {
  placeId: string;
  name: string;
  address: string;
  zip: string | null;
  city: string | null;
  phone: string | null;
  website: string | null;
  primaryType: string | null;
  hours: string | null;
  rating: number | null;
  ratingCount: number | null;
  mapsUrl: string | null;
  ratingEligible: boolean;
};
export const getPlacesEnabled = () => api<{ enabled: boolean }>("/places/enabled");
export const searchPlaces = (query: string) =>
  api<{ results: PlaceCandidate[] }>("/places/search", { method: "POST", body: JSON.stringify({ query }) });
export const getPlaceDetails = (placeId: string) => api<PlaceDetails>(`/places/${encodeURIComponent(placeId)}`);

export type InternalCampaign = {
  id: string;
  name: string;
  owner: string;
  status: string;
  createdAt: string;
  youtubeLaunched: boolean;
  metaStatus: string | null;
};
export const listInternalCampaigns = () => api<{ campaigns: InternalCampaign[] }>("/admin/internal-campaigns");


// India pilot, step 1 (api routes/indiaPilot.ts): ADMIN-ONLY preview.
export const getIndiaPilotStatus = () => api<{ enabled: boolean; region: "US" | "IN" }>("/india-pilot/status");

export type IndiaPilotAdmin = {
  mode: "off" | "admin";
  minDailyBudgetInr: number;
  maxDailyBudgetInr: number;
  inAccounts: number;
  testCustomers: { id: string; name: string; region: "US" | "IN"; createdAt: string }[];
  chargesEnabledForIn: boolean;
  billingModeForIn: "customer";
};
export const getIndiaPilotAdmin = () => api<IndiaPilotAdmin>("/admin/india-pilot");
export const createIndiaTestCustomer = (name: string, phone?: string) =>
  api<{ id: string; name: string; region: "IN" }>("/admin/india-pilot/test-customers", {
    method: "POST",
    body: JSON.stringify({ name, ...(phone ? { phone } : {}) }),
  });
export const setIndiaTestCustomerRegion = (id: string, region: "US" | "IN") =>
  api<{ id: string; region: "US" | "IN" }>(`/admin/india-pilot/test-customers/${id}/region`, {
    method: "POST",
    body: JSON.stringify({ region }),
  });

// Public business preview for the landing page (no account yet). api routes/places.ts.
export type PublicPlacePreview = Pick<PlaceDetails, "placeId" | "name" | "address" | "city" | "primaryType" | "rating" | "ratingCount">;
export const publicSearchPlaces = (query: string) =>
  api<{ results: PlaceCandidate[] }>("/public/places/search", { method: "POST", body: JSON.stringify({ query }) });
export const publicPlacePreview = (placeId: string) => api<PublicPlacePreview>(`/public/places/${encodeURIComponent(placeId)}`);
