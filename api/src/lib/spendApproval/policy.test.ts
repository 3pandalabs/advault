import { describe, expect, it } from "vitest";
import { buildLaunchOperations, type LaunchPlan } from "../googleAds/demandGen.js";
import { needsSpendApproval, spendLock, todayIn } from "./policy.js";

const c = { dailyBudgetCents: 500, runDays: 7, spendApprovalStatus: "approved", spendApprovalTotalMinor: 3500, spendApprovalRunDays: 7 };

describe("spendLock", () => {
  it("opens only for the approved total and days", () => {
    expect(spendLock(c)).toEqual({ ok: true, totalMinor: 3500 });
    expect(spendLock({ ...c, dailyBudgetCents: 501 })).toEqual({ ok: false, error: "spend_total_changed" });
    expect(spendLock({ ...c, runDays: null })).toEqual({ ok: false, error: "run_length_required" });
    // Same total over other days is still a different ask.
    expect(spendLock({ ...c, runDays: 14, dailyBudgetCents: 250 })).toEqual({ ok: false, error: "spend_total_changed" });
  });
  it("a shop's ad is not locked", () => {
    const shop = { ownerInternal: false, targetCountries: null, hasLinkedVideo: false, spendApprovalStatus: null };
    expect(needsSpendApproval(shop)).toBe(false);
    expect(needsSpendApproval({ ...shop, hasLinkedVideo: true })).toBe(true);
    expect(needsSpendApproval({ ...shop, targetCountries: ["IN"] })).toBe(true);
    expect(needsSpendApproval({ ...shop, ownerInternal: true })).toBe(true);
  });
});

it("todayIn: the ad account's own date", () => {
  const lateEvening = new Date("2027-01-03T02:00:00Z");
  expect(todayIn("America/New_York", lateEvening)).toBe("2027-01-02");
  expect(todayIn("Asia/Kolkata", lateEvening)).toBe("2027-01-03");
  expect(todayIn(null, lateEvening)).toBe("2027-01-03");
  expect(todayIn("Not/AZone", lateEvening)).toBe("2027-01-03");
});

describe("the budget Google gets", () => {
  const plan = {
    customerId: "1", nameSuffix: "x", campaignName: "c", dailyBudgetCents: 500, finalUrl: "https://example.com",
    geoTargetConstants: ["geoTargetConstants/2356"], housing: false,
    copy: { headlines: ["h"], longHeadlines: ["l"], descriptions: ["d"], businessName: "b", callToAction: null },
    videos: [{ existing: "v" }], logo: { existing: "l" }, endDate: "2027-01-08",
  } as unknown as LaunchPlan;
  const budget = (p: LaunchPlan) =>
    (buildLaunchOperations(p)[0] as { campaignBudgetOperation: { create: Record<string, unknown> } }).campaignBudgetOperation.create;

  it("a fixed total replaces the daily amount", () => {
    const b = budget({ ...plan, totalBudgetCents: 3500 });
    expect(b).toMatchObject({ totalAmountMicros: "35000000", period: "CUSTOM_PERIOD" });
    expect(b).not.toHaveProperty("amountMicros");
  });
  it("everyone else keeps the daily amount", () => {
    const b = budget(plan);
    expect(b).toMatchObject({ amountMicros: "5000000" });
    expect(b).not.toHaveProperty("totalAmountMicros");
  });
  it("a total with no end date is refused", () => {
    expect(() => buildLaunchOperations({ ...plan, totalBudgetCents: 3500, endDate: null })).toThrow(/end date/);
  });
});
