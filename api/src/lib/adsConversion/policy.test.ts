import { describe, expect, it } from "vitest";
import { buildUploadBody, conversionDateTime, gclidStillUsable, servingState, validGclid } from "./policy.js";

describe("adsConversion policy", () => {
  it("accepts real-looking click ids and drops junk", () => {
    expect(validGclid("Cj0KCQiAwbitBhDIARIsABfYDvA_x-123456789")).toBe("Cj0KCQiAwbitBhDIARIsABfYDvA_x-123456789");
    expect(validGclid("short")).toBeNull();
    expect(validGclid("has space in it 12345678901234567890")).toBeNull();
    expect(validGclid(undefined)).toBeNull();
    expect(validGclid("a".repeat(201))).toBeNull();
  });
  it("formats the conversion time the way Google wants", () => {
    expect(conversionDateTime(new Date("2026-12-05T14:03:09.123Z"))).toBe("2026-12-05 14:03:09+00:00");
  });
  it("stops after 90 days", () => {
    const now = new Date("2026-12-05T00:00:00Z");
    expect(gclidStillUsable(new Date("2026-09-10T00:00:00Z"), now)).toBe(true);
    expect(gclidStillUsable(new Date("2026-09-01T00:00:00Z"), now)).toBe(false);
  });
  it("builds one conversion with a dashless customer id", () => {
    const b = buildUploadBody({ customerId: "233-893-8074", actionId: "999", gclid: "x".repeat(24), at: new Date("2026-12-05T00:00:00Z") });
    expect(b.conversions).toHaveLength(1);
    expect(b.conversions[0].conversionAction).toBe("customers/2338938074/conversionActions/999");
    expect(b.partialFailure).toBe(true);
  });
  it("tells serving from stalled", () => {
    expect(servingState("paused", "2026-12-01", "2026-12-05")).toBe("not_live");
    expect(servingState("live", null, "2026-12-05")).toBe("no_clicks_yet");
    expect(servingState("live", "2026-12-04", "2026-12-05")).toBe("serving");
    expect(servingState("live", "2026-12-03", "2026-12-05")).toBe("stalled");
  });
});
