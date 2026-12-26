import { describe, expect, it } from "vitest";
import { createPublicPlacesLimiter, toPublicPreview } from "./publicLimit.js";

describe("public places limiter", () => {
  it("limits per IP per hour, then lets the window pass", () => {
    const allow = createPublicPlacesLimiter(3, 100);
    const t = 1_000_000;
    expect([1, 2, 3].map(() => allow("1.1.1.1", t))).toEqual(["ok", "ok", "ok"]);
    expect(allow("1.1.1.1", t + 1000)).toBe("ip_limited");
    expect(allow("2.2.2.2", t + 1000)).toBe("ok");
    expect(allow("1.1.1.1", t + 61 * 60_000)).toBe("ok");
  });

  it("has a global daily ceiling across IPs, reset after a day", () => {
    const allow = createPublicPlacesLimiter(10, 3);
    const t = 5_000_000;
    expect(allow("a", t)).toBe("ok");
    expect(allow("b", t)).toBe("ok");
    expect(allow("c", t)).toBe("ok");
    expect(allow("d", t)).toBe("day_limited");
    expect(allow("d", t + 25 * 60 * 60_000)).toBe("ok");
  });

  it("the preview drops phone, website and hours", () => {
    const out = toPublicPreview({
      placeId: "ChIJabcdefghij", name: "A", address: "x", city: "Y", primaryType: "plumber", rating: 4.5, ratingCount: 10,
      phone: "555", website: "https://a.test", hours: "Mon",
    } as never);
    expect(Object.keys(out).sort()).toEqual(["address", "city", "name", "placeId", "primaryType", "rating", "ratingCount"]);
  });
});
