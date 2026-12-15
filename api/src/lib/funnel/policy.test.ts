import { describe, expect, it } from "vitest";
import { hasUtm, mergeFunnel, normaliseUtm, normaliseUtmTag, resolveRange, totalsBySource } from "./policy.js";

describe("funnel policy", () => {
  it("normalises tags", () => {
    expect(normaliseUtmTag(" FaceBook ")).toBe("facebook");
    expect(normaliseUtmTag("a@b.com")).toBe("");
    expect(normaliseUtmTag("x".repeat(65))).toBe("");
    expect(normaliseUtmTag(5)).toBe("");
    expect(hasUtm(normaliseUtm({ medium: "cpc" }))).toBe(false);
    expect(hasUtm(normaliseUtm({ campaign: "c1" }))).toBe(true);
  });
  it("resolves ranges", () => {
    const now = new Date("2026-12-15T10:00:00Z");
    expect(resolveRange(undefined, undefined, now)).toEqual({ from: "2026-11-16", to: "2026-12-15" });
    expect(resolveRange("2026-12-01", "2026-12-10", now)).toEqual({ from: "2026-12-01", to: "2026-12-10" });
    expect(resolveRange("2026-02-30", undefined, now)).toBeNull();
    expect(resolveRange("2026-12-10", "2026-12-01", now)).toBeNull();
  });
  it("merges and totals", () => {
    const rows = mergeFunnel(
      [{ day: "2026-12-01", source: "x", campaign: "", visits: 10 }],
      [{ day: "2026-12-01", source: "x", campaign: "", signups: 2, firstCampaign: 1, firstAd: 1, firstPayment: 0 }],
    );
    expect(rows).toEqual([{ day: "2026-12-01", source: "x", campaign: "", visits: 10, signups: 2, firstCampaign: 1, firstAd: 1, firstPayment: 0 }]);
    expect(totalsBySource(rows)[0]).toMatchObject({ visits: 10, signups: 2 });
  });
});
