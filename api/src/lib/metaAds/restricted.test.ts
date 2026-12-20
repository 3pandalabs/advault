import { describe, expect, it } from "vitest";
import { metaAdsMode } from "./env.js";
import { categoryPolicy, metaCallerDecision, metaOwnerTier } from "./policy.js";
import { restrictedReason } from "./restricted.js";

describe("restrictedReason (allowlisted customers, v1)", () => {
  it("lets ordinary local services through", () => {
    for (const c of ["Plumbing", "Electrical", "HVAC", "Restaurant", "Landscaping", "Auto repair", "Car wash", "Cleaning services", "Pet grooming", "Hair salon", "Yoga studio", "Software", "", null]) {
      expect(restrictedReason(c), String(c)).toBeNull();
    }
  });
  it("refuses real estate in every spelling the repo already recognises", () => {
    for (const c of ["Real estate", "Realtor", "Homes for sale", "Mortgage broker"]) {
      expect(restrictedReason(c), c).toBe("real_estate");
    }
  });
  it("refuses each excluded vertical with its reason", () => {
    const cases: [string, string][] = [
      ["Payday loans", "credit_financial"],
      ["Insurance agency", "credit_financial"],
      ["Staffing agency", "employment"],
      ["Political advocacy", "politics_issues"],
      ["Dentistry", "health"],
      ["Chiropractor", "health"],
      ["Med spa", "cosmetic_weight_loss"],
      ["Weight loss coaching", "cosmetic_weight_loss"],
      ["Craft brewery", "alcohol"],
      ["Wine shop", "alcohol"],
      ["Casino bus tours", "gambling"],
      ["Crypto exchange", "crypto"],
      ["Adult store", "adult"],
      ["Vape shop", "restricted_goods"],
      ["Network marketing", "mlm"],
    ];
    for (const [c, r] of cases) expect(restrictedReason(c), c).toBe(r);
  });
  it("refuses before/after imagery whatever the category", () => {
    expect(restrictedReason("Landscaping", { hasBeforeAfter: true })).toBe("before_after");
    expect(restrictedReason("Landscaping", { hasBeforeAfter: false })).toBeNull();
  });
});

describe("allowlist mode: who and what", () => {
  const facts = { role: "advertiser", isInternal: false, testAsCustomer: false, deleted: false };
  it("env value allowlist is recognised; junk stays off", () => {
    const prev = process.env.META_ADS_MODE;
    process.env.META_ADS_MODE = "allowlist";
    expect(metaAdsMode()).toBe("allowlist");
    process.env.META_ADS_MODE = "everyone";
    expect(metaAdsMode()).toBe("off");
    if (prev === undefined) delete process.env.META_ADS_MODE;
    else process.env.META_ADS_MODE = prev;
  });
  it("an invited customer is allowed only in allowlist mode, never as admin", () => {
    const invited = { ...facts, metaAdsEnabled: true };
    for (const mode of ["off", "admin", "internal"] as const) {
      expect(metaCallerDecision(mode, invited).allowed, mode).toBe(false);
    }
    expect(metaCallerDecision("allowlist", invited)).toEqual({ allowed: true, admin: false });
    expect(metaCallerDecision("allowlist", { ...invited, deleted: true }).allowed).toBe(false);
    expect(metaCallerDecision("allowlist", facts).allowed).toBe(false); // not invited
  });
  it("internal accounts and admins are unchanged and still work in allowlist mode", () => {
    expect(metaCallerDecision("allowlist", { ...facts, isInternal: true })).toEqual({ allowed: true, admin: false });
    expect(metaCallerDecision("allowlist", { ...facts, role: "admin" })).toEqual({ allowed: true, admin: true });
    expect(metaCallerDecision("allowlist", { ...facts, role: "admin", testAsCustomer: true }).allowed).toBe(false);
  });
  it("owner tier is allowlisted only with the flag AND the mode", () => {
    const o = { role: "advertiser", isInternal: false, metaAdsEnabled: true };
    expect(metaOwnerTier(o, "allowlist")).toBe("allowlisted");
    expect(metaOwnerTier(o, "internal")).toBe("customer");
    expect(metaOwnerTier(o)).toBe("customer");
    expect(metaOwnerTier({ ...o, metaAdsEnabled: false }, "allowlist")).toBe("customer");
  });
  it("category policy for the allowlisted tier", () => {
    expect(categoryPolicy("allowlisted", "Plumbing")).toEqual({ ok: true, categories: [] });
    const re = categoryPolicy("allowlisted", "Real estate");
    expect(re).toMatchObject({ ok: false, code: "category_not_available", reason: "real_estate" });
    expect(categoryPolicy("allowlisted", "Plumbing", { hasBeforeAfter: true })).toMatchObject({ ok: false, reason: "before_after" });
    // unchanged tiers
    expect(categoryPolicy("customer", "Plumbing")).toMatchObject({ code: "meta_not_available" });
    expect(categoryPolicy("internal", "Real estate")).toEqual({ ok: true, categories: ["HOUSING"] });
  });
});
