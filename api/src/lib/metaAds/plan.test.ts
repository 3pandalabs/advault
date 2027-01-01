import { describe, expect, it } from "vitest";
import { buildMetaPlan, buildTargeting, metaPlanIssues, metaUtmUrl, type MetaPlanInput } from "./plan.js";
import { spendToMicros, parseInsights } from "./insights.js";

const base: MetaPlanInput = {
  campaignId: "31415eeb-0000-4000-8000-000000000000",
  name: "RsvpVault spring",
  businessName: "RsvpVault",
  businessCategory: "Software",
  callToAction: "Learn more",
  landingUrl: "https://rsvpvault.3pandalabs.com",
  targetZipCodes: ["10001", "10002"],
  targetAddress: null,
  radiusMiles: 10,
  audienceFilters: null,
  dailyBudgetCents: 1500,
  currencyCode: "USD",
  endsOn: "2026-12-31",
  headline: null,
  message: "Plan your party",
  pageId: "1487557907766034",
  instagramActorId: "999",
  apiVersion: "v21.0",
};

const housing: MetaPlanInput = {
  ...base,
  businessCategory: "Real estate",
  targetZipCodes: [],
  targetAddress: { street: "1 Main St", city: "Newark", state: "NJ", postalCode: "07102" },
  radiusMiles: 15,
};

describe("metaPlanIssues", () => {
  it("accepts a plain campaign with ZIPs", () => {
    expect(metaPlanIssues(base)).toEqual([]);
  });

  it("accepts housing at exactly 15 miles", () => {
    expect(metaPlanIssues(housing)).toEqual([]);
  });

  it("refuses a housing radius under 15 miles", () => {
    expect(metaPlanIssues({ ...housing, radiusMiles: 14 })).toContain("radius_below_housing_minimum");
  });

  it("refuses housing with ZIPs, ages or genders", () => {
    const issues = metaPlanIssues({
      ...housing,
      targetZipCodes: ["07102"],
      audienceFilters: { ages: ["25-34"], genders: ["female"] },
    });
    expect(issues).toContain("housing_zip_targeting_not_allowed");
    expect(issues).toContain("housing_demographics_not_allowed");
  });

  it("needs an address for housing, a landing url, USD and $1", () => {
    expect(metaPlanIssues({ ...housing, targetAddress: null })).toContain("listing_address_required");
    expect(metaPlanIssues({ ...base, landingUrl: null })).toContain("landing_url_required");
    expect(metaPlanIssues({ ...base, currencyCode: "INR" })).toContain("currency_unsupported");
    expect(metaPlanIssues({ ...base, dailyBudgetCents: 50 })).toContain("budget_below_minimum");
  });

  it("caps the radius at 50 miles", () => {
    expect(metaPlanIssues({ ...housing, radiusMiles: 51 })).toContain("radius_above_maximum");
  });
});

describe("buildMetaPlan", () => {
  it("creates everything PAUSED with a traffic objective", () => {
    const p = buildMetaPlan(base);
    expect(p.campaign).toMatchObject({ objective: "OUTCOME_TRAFFIC", status: "PAUSED", special_ad_categories: [], is_adset_budget_sharing_enabled: false });
    expect(p.adSet).toMatchObject({ status: "PAUSED", daily_budget: 1500, end_time: "2026-12-31T23:59:59+0000" });
    expect(p.buildAd({ adSetId: "1", creativeId: "2" })).toMatchObject({ status: "PAUSED", adset_id: "1" });
  });

  it("tags the HOUSING category and never sends age, gender or ZIP", () => {
    const p = buildMetaPlan(housing);
    expect(p.campaign.special_ad_categories).toEqual(["HOUSING"]);
    const t = p.adSet.targeting as Record<string, unknown>;
    expect(t.age_min).toBeUndefined();
    expect(t.genders).toBeUndefined();
    expect(JSON.stringify(t)).not.toContain("zips");
    expect(t.geo_locations).toEqual({
      custom_locations: [{ address_string: "1 Main St, Newark, NJ 07102", radius: 15, distance_unit: "mile" }],
    });
  });

  it("ignores demographic filters on housing even if present", () => {
    const t = buildTargeting({ ...housing, audienceFilters: { ages: ["25-34"], genders: ["male"] } });
    expect(t.age_min).toBeUndefined();
    expect(t.genders).toBeUndefined();
  });

  it("uses ZIPs and demographics for non-housing", () => {
    const t = buildTargeting({ ...base, audienceFilters: { ages: ["25-34", "35-44"], genders: ["female"] } });
    expect(t.geo_locations).toEqual({ zips: [{ key: "US:10001" }, { key: "US:10002" }] });
    expect(t).toMatchObject({ age_min: 25, age_max: 44, genders: [2] });
  });

  it("targets Indian PIN codes as India, not the US", () => {
    const t = buildMetaPlan({ ...base, targetZipCodes: ["333026", "333031"] }).adSet.targeting as Record<string, unknown>;
    expect(t.geo_locations).toEqual({ zips: [{ key: "IN:333026" }, { key: "IN:333031" }] });
  });

  it("builds the video creative with Page, link and Learn more", () => {
    const c = buildMetaPlan(base).buildCreative({ videoId: "77", thumbnailUrl: "https://t.example/x.jpg" });
    expect(c.instagram_actor_id).toBe("999");
    expect(c.object_story_spec).toMatchObject({
      page_id: "1487557907766034",
      video_data: {
        video_id: "77",
        image_url: "https://t.example/x.jpg",
        call_to_action: {
          type: "LEARN_MORE",
          value: { link: "https://rsvpvault.3pandalabs.com?utm_source=meta&utm_medium=paid&utm_campaign=31415eeb-0000-4000-8000-000000000000" },
        },
      },
    });
  });

  it("uses instagram_user_id on newer API versions", () => {
    const c = buildMetaPlan({ ...base, apiVersion: "v24.0" }).buildCreative({ videoId: "1", thumbnailUrl: null });
    expect(c.instagram_user_id).toBe("999");
    expect(buildMetaPlan({ ...base, apiVersion: "v24.0" }).campaign.is_adset_budget_sharing_enabled).toBe(false);
  });
});

describe("metaUtmUrl", () => {
  it("keeps existing tags and fragments", () => {
    expect(metaUtmUrl("https://a.test/p?utm_source=x#top", "c1")).toBe(
      "https://a.test/p?utm_source=x&utm_medium=paid&utm_campaign=c1#top",
    );
  });
});

describe("insights parsing", () => {
  it("converts spend to micros without float drift", () => {
    expect(spendToMicros("12.34")).toBe(12_340_000);
    expect(spendToMicros("0.1")).toBe(100_000);
    expect(spendToMicros(undefined)).toBe(0);
  });
  it("maps a day row", () => {
    expect(
      parseInsights([{ date_start: "2026-12-01", impressions: "100", reach: "80", inline_link_clicks: "3", spend: "1.5" }]),
    ).toEqual([{ date: "2026-12-01", impressions: 100, reach: 80, linkClicks: 3, spendMicros: 1_500_000 }]);
  });
});
