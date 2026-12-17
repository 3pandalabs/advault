import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkIndiaDailyBudget, formatInr, monthlyEquivalentPaise } from "./budget.js";
import { endCardPhoneIndia } from "./endCard.js";
import { indiaMinDailyBudgetPaise, indiaPilotMode, isIndiaPilotEnabled } from "./env.js";
import { INDIA_CITIES, normalizePin, planIndiaTargets, type GeoResolver } from "./geo.js";
import { advaultMayCharge, indiaCallerAllowed, offeredModesForRegion, regionOf, signupRegion } from "./policy.js";
import { SCRIPT_TEMPLATES, VOICE_MAP, fillTemplate, planVoiceover, scriptTemplateFor } from "./voice.js";

afterEach(() => vi.unstubAllEnvs());

describe("INDIA_PILOT_MODE", () => {
  it("defaults to off and ignores junk", () => {
    expect(indiaPilotMode()).toBe("off");
    vi.stubEnv("INDIA_PILOT_MODE", "internal");
    expect(indiaPilotMode()).toBe("off");
    vi.stubEnv("INDIA_PILOT_MODE", " Admin ");
    expect(indiaPilotMode()).toBe("admin");
    expect(isIndiaPilotEnabled()).toBe(true);
  });
  it("floor defaults to Rs 150 and is overridable by env", () => {
    expect(indiaMinDailyBudgetPaise()).toBe(15_000);
    vi.stubEnv("INDIA_MIN_DAILY_BUDGET_INR", "200");
    expect(indiaMinDailyBudgetPaise()).toBe(20_000);
    vi.stubEnv("INDIA_MIN_DAILY_BUDGET_INR", "abc");
    expect(indiaMinDailyBudgetPaise()).toBe(15_000);
  });
});

describe("gating policy", () => {
  const admin = { role: "admin", testAsCustomer: false, deleted: false };
  it("mode off allows nobody", () => expect(indiaCallerAllowed("off", admin)).toBe(false));
  it("admin mode allows admins, incl. acting as customer, and admin-owned test customers", () => {
    expect(indiaCallerAllowed("admin", admin)).toBe(true);
    expect(indiaCallerAllowed("admin", { ...admin, testAsCustomer: true })).toBe(true);
    expect(indiaCallerAllowed("admin", { role: "advertiser", testAsCustomer: false, deleted: false, testOwnerId: "a" })).toBe(true);
  });
  it("never allows customers, deleted admins or logged-out", () => {
    expect(indiaCallerAllowed("admin", { role: "advertiser", testAsCustomer: false, deleted: false })).toBe(false);
    expect(indiaCallerAllowed("admin", { ...admin, deleted: true })).toBe(false);
    expect(indiaCallerAllowed("admin", null)).toBe(false);
  });
  it("signup region: off ignores IN, admin mode refuses it, US always fine", () => {
    expect(signupRegion("off", "IN")).toEqual({ ok: true, region: "US" });
    expect(signupRegion("admin", "IN")).toEqual({ ok: false, error: "india_pilot_not_open" });
    expect(signupRegion("admin", undefined)).toEqual({ ok: true, region: "US" });
    expect(signupRegion("admin", "US")).toEqual({ ok: true, region: "US" });
  });
  it("regionOf defaults to US", () => {
    expect(regionOf(null)).toBe("US");
    expect(regionOf("IN")).toBe("IN");
    expect(regionOf("DE")).toBe("US");
  });
});

describe("billing for IN", () => {
  it("never offers platform billing to IN, leaves US alone", () => {
    const both = { platform: true, customer: true };
    expect(offeredModesForRegion("IN", both)).toEqual({ platform: false, customer: true });
    expect(offeredModesForRegion("US", both)).toEqual(both);
  });
  it("AdVault may not charge IN", () => {
    expect(advaultMayCharge("IN")).toBe(false);
    expect(advaultMayCharge("US")).toBe(true);
    expect(advaultMayCharge(undefined)).toBe(true);
  });
});

describe("INR budgets", () => {
  it("enforces the floor and the ceiling in paise", () => {
    expect(checkIndiaDailyBudget(15_000).ok).toBe(true);
    const low = checkIndiaDailyBudget(14_999);
    expect(low.ok).toBe(false);
    if (!low.ok) {
      expect(low.error).toBe("budget_below_minimum");
      expect(low.minDailyBudgetMinor).toBe(15_000);
      expect(low.detail).toContain("Rs 150");
      expect(low.detail).toContain("Rs 4,560"); // 150 x 30.4
    }
    expect(checkIndiaDailyBudget(500_001).ok).toBe(false);
  });
  it("monthly equivalent and formatting", () => {
    expect(monthlyEquivalentPaise(15_000)).toBe(456_000);
    expect(formatInr(15_000)).toBe("Rs 150");
    expect(formatInr(12_345)).toBe("Rs 123.45");
  });
});

describe("India geo targeting (fixtures, no live Google call)", () => {
  const fixture: Record<string, string> = {
    "500001": "geoTargetConstants/FIXTURE-500001",
    "110001": "geoTargetConstants/FIXTURE-110001",
    "Hyderabad, Telangana": "geoTargetConstants/FIXTURE-HYD",
  };
  const resolver: GeoResolver = async (names) => names.map((n) => fixture[n]).filter((x): x is string => !!x);
  const none: GeoResolver = async () => [];

  it("validates PINs", () => {
    expect(normalizePin("500 001")).toBe("500001");
    expect(normalizePin("012345")).toBeNull();
    expect(normalizePin("5000")).toBeNull();
    expect(normalizePin("50000a")).toBeNull();
  });
  it("resolves PINs", async () => {
    const r = await planIndiaTargets({ pins: ["500001", "110001", "500001"] }, resolver);
    expect(r).toMatchObject({ ok: true, via: "pin", droppedPins: [] });
    if (r.ok) expect(r.geoTargetConstants).toHaveLength(2);
  });
  it("reports PINs Google did not resolve", async () => {
    const r = await planIndiaTargets({ pins: ["500001", "560001"] }, resolver);
    expect(r).toMatchObject({ ok: true, via: "pin" });
    if (r.ok) expect(r.droppedPins).toHaveLength(1);
  });
  it("falls back to the city, then to a radius", async () => {
    const city = await planIndiaTargets({ pins: ["560001"], cityKeys: ["hyderabad"] }, resolver);
    expect(city).toMatchObject({ ok: true, via: "city", droppedPins: ["560001"] });
    const radius = await planIndiaTargets({ pins: [], cityKeys: ["hyderabad"], radiusKm: 12 }, none);
    expect(radius).toMatchObject({ ok: true, via: "radius", proximity: { radiusKm: 12 } });
  });
  it("rejects bad input", async () => {
    expect(await planIndiaTargets({ pins: ["12"] }, resolver)).toMatchObject({ ok: false, error: "invalid_pin" });
    expect(await planIndiaTargets({ pins: [] }, resolver)).toMatchObject({ ok: false, error: "no_location" });
    expect(await planIndiaTargets({ pins: [], cityKeys: ["atlantis"] }, resolver)).toMatchObject({ ok: false, error: "unknown_city" });
    expect(await planIndiaTargets({ pins: ["560001"] }, none)).toMatchObject({ ok: false, error: "no_location" });
    expect(INDIA_CITIES.length).toBeGreaterThan(5);
  });
});

describe("voice stub", () => {
  it("never returns audio: hi/te are pending, English is skipped", () => {
    expect(planVoiceover("hi")).toEqual({ status: "pending", language: "hi", reason: "pending, needs spend approval + native review" });
    expect(planVoiceover("te").status).toBe("pending");
    expect(planVoiceover("en-IN").status).toBe("skipped");
    expect(planVoiceover(null).status).toBe("skipped");
  });
  it("no voice is assigned and every template is flagged for native review", () => {
    for (const v of Object.values(VOICE_MAP)) expect(v.voiceId).toBeNull();
    expect(SCRIPT_TEMPLATES.length).toBeGreaterThanOrEqual(8);
    for (const t of SCRIPT_TEMPLATES) expect(t.reviewStatus).toBe("needs_native_review");
    const cats = new Set(SCRIPT_TEMPLATES.map((t) => t.category));
    expect(cats.size).toBeGreaterThanOrEqual(4);
    for (const c of cats) for (const l of ["hi", "te"] as const) expect(scriptTemplateFor(c, l)).not.toBeNull();
  });
  it("fills placeholders", () => {
    const t = scriptTemplateFor("salon", "hi")!;
    const out = fillTemplate(t, { shop: "Rani Salon", area: "Kukatpally", offer: "20% off" }).join(" ");
    expect(out).toContain("Rani Salon");
    expect(out).not.toMatch(/\{(shop|area|offer)\}/);
  });
});

describe("end card +91", () => {
  const ok = { region: "IN", pilotOn: true };
  it("formats the advertiser's own Indian mobile", () => {
    expect(endCardPhoneIndia({ ...ok, phone: "+91 98765 43210" })).toBe("+91 98765 43210");
    expect(endCardPhoneIndia({ ...ok, phone: "+919876543210" })).toBe("+91 98765 43210");
  });
  it("nothing for US accounts, pilot off, non-Indian or malformed numbers", () => {
    expect(endCardPhoneIndia({ region: "US", pilotOn: true, phone: "+919876543210" })).toBeNull();
    expect(endCardPhoneIndia({ region: "IN", pilotOn: false, phone: "+919876543210" })).toBeNull();
    expect(endCardPhoneIndia({ ...ok, phone: "+13323168453" })).toBeNull();
    expect(endCardPhoneIndia({ ...ok, phone: "+911234567890" })).toBeNull();
    expect(endCardPhoneIndia({ ...ok, phone: null })).toBeNull();
  });
});

describe("no AdVault charge for IN accounts (no Stripe/Razorpay/Paddle reached)", () => {
  it("assertAdvaultMayCharge throws for IN and passes for US", async () => {
    let region = "IN";
    vi.resetModules();
    vi.doMock("../../db/index.js", () => ({ db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ region }] }) }) }) } }));
    const { assertAdvaultMayCharge } = await import("./chargeGuard.js");
    await expect(assertAdvaultMayCharge("u")).rejects.toMatchObject({ code: "india_pilot_no_charge", statusCode: 403 });
    region = "US";
    await expect(assertAdvaultMayCharge("u")).resolves.toBeUndefined();
    vi.doUnmock("../../db/index.js");
  });

  // Source scan: every non-test file that picks a payment provider for a checkout
  // must call the guard first, so a NEW charge path cannot be added unguarded.
  it("every file that calls providerFor/subscriptionProviderFor also calls assertAdvaultMayCharge", () => {
    const root = join(__dirname, "..", "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) {
          const src = readFileSync(p, "utf8");
          const code = src.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
          const defines = /export function (providerFor|subscriptionProviderFor)\(/.test(src);
          if (!defines && /\b(providerFor|subscriptionProviderFor)\(/.test(code) && !src.includes("assertAdvaultMayCharge(")) offenders.push(p);
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
