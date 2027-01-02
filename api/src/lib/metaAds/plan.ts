import {
  TARGETING_VIOLATION_DETAIL,
  isHousingCategory,
  normalizeAudienceFilters,
  targetingViolations,
  type AudienceFilters,
  type TargetAddress,
} from "../audience/policy.js";

// AdVault campaign -> Meta Marketing API objects. PURE: no db, no fetch, so
// every rule (housing especially) is unit-tested in plan.test.ts.
//
// Meta's housing rules (special_ad_categories HOUSING): no age, gender or
// postal-code targeting, and a location radius of at least 15 miles. A housing
// ad that breaks them is rejected or restricted, so we refuse it ourselves.

export const META_HOUSING_MIN_RADIUS_MILES = 15;
export const META_MAX_RADIUS_MILES = 50;
export const META_MIN_DAILY_BUDGET_MINOR = 100;

export type MetaPlanInput = {
  campaignId: string;
  name: string;
  businessName: string;
  businessCategory: string;
  callToAction: string;
  landingUrl: string | null;
  targetZipCodes: string[] | null;
  targetAddress: TargetAddress | null;
  radiusMiles: number;
  audienceFilters: AudienceFilters | null;
  dailyBudgetCents: number;
  currencyCode: string;
  /** Last serving day, YYYY-MM-DD; null = no end. */
  endsOn: string | null;
  headline: string | null;
  message: string | null;
  pageId: string;
  instagramActorId: string | null;
  apiVersion: string;
  /** Per-campaign daily budget limits (lib/metaAds/policy.metaBudgetLimits). Absent = only Meta's own $1 floor. */
  budgetLimits?: { minCents: number; maxCents: number };
  /** Add the "Ad made with AdVault" line to the ad text (default true). */
  brandingLine?: boolean;
};

export const META_BRANDING_LINE = "Ad made with AdVault";

export type MetaPlanIssue =
  | "landing_url_required"
  | "budget_below_minimum"
  | "budget_above_maximum"
  | "radius_below_housing_minimum"
  | "radius_above_maximum"
  | "audience_filters_not_supported_for_housing"
  | "currency_unsupported"
  | "targeting_not_defined"
  | "housing_demographics_not_allowed"
  | "housing_zip_targeting_not_allowed"
  | "listing_address_required"
  | "zip_codes_required"
  | "housing_country_targeting_not_allowed"
  | "one_kind_of_area_only";

export const META_ISSUE_DETAIL: Record<MetaPlanIssue, string> = {
  landing_url_required: "Meta ads need a website to send people to. Add the campaign's website first.",
  budget_below_minimum: "The daily budget is below the minimum allowed for Meta ads. Raise it.",
  budget_above_maximum: "The daily budget is above the maximum allowed for Meta ads. Lower it.",
  radius_below_housing_minimum:
    "Housing ads on Meta need a radius of at least 15 miles around the address (Meta's housing minimum). Raise the radius.",
  radius_above_maximum: "Meta allows a radius of at most 50 miles.",
  audience_filters_not_supported_for_housing:
    "Housing ads on Meta can't target by age, gender or family status. Remove those filters.",
  currency_unsupported: "Only USD campaigns can run on Meta here.",
  targeting_not_defined: "Add an address or ZIP codes to target.",
  housing_demographics_not_allowed: TARGETING_VIOLATION_DETAIL.housing_demographics_not_allowed,
  housing_zip_targeting_not_allowed: TARGETING_VIOLATION_DETAIL.housing_zip_targeting_not_allowed,
  listing_address_required: TARGETING_VIOLATION_DETAIL.listing_address_required,
  zip_codes_required: TARGETING_VIOLATION_DETAIL.zip_codes_required,
  housing_country_targeting_not_allowed: TARGETING_VIOLATION_DETAIL.housing_country_targeting_not_allowed,
  one_kind_of_area_only: TARGETING_VIOLATION_DETAIL.one_kind_of_area_only,
};

export function metaUtmUrl(url: string, campaignId: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return url;
  const wanted: [string, string][] = [
    ["utm_source", "meta"],
    ["utm_medium", "paid"],
    ["utm_campaign", campaignId],
  ];
  const missing = wanted.filter(([k]) => !parsed.searchParams.has(k));
  if (missing.length === 0) return url;
  const hashAt = url.indexOf("#");
  const base = hashAt === -1 ? url : url.slice(0, hashAt);
  const fragment = hashAt === -1 ? "" : url.slice(hashAt);
  const extra = missing.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
  const sep = !base.includes("?") ? "?" : base.endsWith("?") || base.endsWith("&") ? "" : "&";
  return `${base}${sep}${extra}${fragment}`;
}

/** Every reason this campaign can't be sent to Meta as it stands. */
export function metaPlanIssues(i: MetaPlanInput): MetaPlanIssue[] {
  const out: MetaPlanIssue[] = [];
  const housing = isHousingCategory(i.businessCategory);
  // Whole countries are YouTube only for now, so they are not passed on: a
  // country campaign is refused here ("add ZIP codes"), never sent to Meta wide.
  for (const v of targetingViolations({
    businessCategory: i.businessCategory,
    targetZipCodes: i.targetZipCodes,
    targetAddress: i.targetAddress,
    audienceFilters: i.audienceFilters,
  })) {
    out.push(v);
  }
  if (!i.landingUrl) out.push("landing_url_required");
  if (i.currencyCode !== "USD") out.push("currency_unsupported");
  const minBudget = Math.max(META_MIN_DAILY_BUDGET_MINOR, i.budgetLimits?.minCents ?? 0);
  if (i.dailyBudgetCents < minBudget) out.push("budget_below_minimum");
  if (i.budgetLimits && i.dailyBudgetCents > i.budgetLimits.maxCents) out.push("budget_above_maximum");
  const usesRadius = housing || !(i.targetZipCodes && i.targetZipCodes.length > 0);
  if (usesRadius) {
    if (!i.targetAddress && !out.includes("listing_address_required")) out.push("targeting_not_defined");
    if (housing && i.radiusMiles < META_HOUSING_MIN_RADIUS_MILES) out.push("radius_below_housing_minimum");
    if (i.radiusMiles > META_MAX_RADIUS_MILES) out.push("radius_above_maximum");
  }
  return out;
}

const AGE_RANGES: Record<string, [number, number]> = {
  "18-24": [18, 24],
  "25-34": [25, 34],
  "35-44": [35, 44],
  "45-54": [45, 54],
  "55-64": [55, 64],
  "65+": [65, 65],
};

/** Meta targeting spec. Housing NEVER carries age, gender or ZIP. */
export function buildTargeting(i: MetaPlanInput): Record<string, unknown> {
  const housing = isHousingCategory(i.businessCategory);
  const targeting: Record<string, unknown> = {
    publisher_platforms: ["facebook", "instagram"],
    targeting_automation: { advantage_audience: 0 },
  };

  if (!housing && i.targetZipCodes && i.targetZipCodes.length > 0) {
    targeting.geo_locations = { zips: i.targetZipCodes.map((z) => ({ key: `US:${z}` })) };
  } else if (i.targetAddress) {
    const a = i.targetAddress;
    targeting.geo_locations = {
      custom_locations: [
        {
          address_string: `${a.street}, ${a.city}, ${a.state} ${a.postalCode}`,
          radius: Math.round(i.radiusMiles),
          distance_unit: "mile",
        },
      ],
    };
  }

  if (!housing) {
    const f = normalizeAudienceFilters(i.audienceFilters);
    const ranges = (f?.ages ?? []).map((a) => AGE_RANGES[a]).filter((r): r is [number, number] => !!r);
    if (ranges.length > 0) {
      targeting.age_min = Math.min(...ranges.map((r) => r[0]));
      const open = (f?.ages ?? []).includes("65+");
      targeting.age_max = open ? 65 : Math.max(...ranges.map((r) => r[1]));
    }
    const genders = (f?.genders ?? []).filter((g) => g !== "unknown");
    if (genders.length === 1) targeting.genders = [genders[0] === "male" ? 1 : 2];
  }
  return targeting;
}

export type MetaPlan = {
  housing: boolean;
  finalUrl: string;
  campaign: Record<string, unknown>;
  adSet: Record<string, unknown>;
  /** Needs the uploaded video id (and its thumbnail) at build time. */
  buildCreative: (video: { videoId: string; thumbnailUrl: string | null }) => Record<string, unknown>;
  buildAd: (ids: { adSetId: string; creativeId: string }) => Record<string, unknown>;
};


/** The business name leads the text (the ad runs from AdVault's Page, so the name must be in the ad itself). */
export function leadWithName(text: string, businessName: string): string {
  const t = text.trim();
  const name = businessName.trim();
  if (!name) return t;
  if (!t) return name;
  return t.toLowerCase().startsWith(name.toLowerCase()) ? t : `${name}: ${t}`;
}

/** Primary text: name first, then the copy, then the small "Ad made with AdVault" line. Max 500. */
export function buildPrimaryText(i: Pick<MetaPlanInput, "message" | "businessName" | "brandingLine">): string {
  const line = i.brandingLine === false ? "" : `\n\n${META_BRANDING_LINE}`;
  const body = leadWithName(i.message ?? i.businessName, i.businessName);
  return body.slice(0, 500 - line.length) + line;
}

function suffix(id: string): string {
  return id.slice(0, 8);
}

export function buildMetaPlan(i: MetaPlanInput): MetaPlan {
  const housing = isHousingCategory(i.businessCategory);
  const finalUrl = metaUtmUrl(i.landingUrl ?? "", i.campaignId);
  const name = `${i.name} [advault ${suffix(i.campaignId)}]`;
  const major = Number(/^v(\d+)\./.exec(i.apiVersion)?.[1] ?? 0);

  const campaign: Record<string, unknown> = {
    name,
    objective: "OUTCOME_TRAFFIC",
    status: "PAUSED",
    special_ad_categories: housing ? ["HOUSING"] : [],
    buying_type: "AUCTION",
    // Meta requires this explicitly when the budget is on the ad set (rejects the campaign without it).
    is_adset_budget_sharing_enabled: false,
  };
  if (housing) campaign.special_ad_category_country = ["US"];

  const adSet: Record<string, unknown> = {
    name: `${name} ad set`,
    status: "PAUSED",
    daily_budget: i.dailyBudgetCents,
    billing_event: "IMPRESSIONS",
    optimization_goal: "LINK_CLICKS",
    bid_strategy: "LOWEST_COST_WITHOUT_CAP",
    destination_type: "WEBSITE",
    targeting: buildTargeting(i),
  };
  if (i.endsOn) adSet.end_time = `${i.endsOn}T23:59:59+0000`;

  const message = buildPrimaryText(i);
  const title = leadWithName(i.headline ?? i.businessName, i.businessName).slice(0, 100);
  const igField = major >= 22 ? "instagram_user_id" : "instagram_actor_id";

  return {
    housing,
    finalUrl,
    campaign,
    adSet,
    buildCreative: ({ videoId, thumbnailUrl }) => {
      const videoData: Record<string, unknown> = {
        video_id: videoId,
        message,
        title,
        call_to_action: { type: "LEARN_MORE", value: { link: finalUrl } },
      };
      if (thumbnailUrl) videoData.image_url = thumbnailUrl;
      const spec: Record<string, unknown> = { page_id: i.pageId, video_data: videoData };
      const creative: Record<string, unknown> = { name: `${name} creative`, object_story_spec: spec };
      if (i.instagramActorId) creative[igField] = i.instagramActorId;
      return creative;
    },
    buildAd: ({ adSetId, creativeId }) => ({
      name: `${name} ad`,
      adset_id: adSetId,
      creative: { creative_id: creativeId },
      status: "PAUSED",
    }),
  };
}
