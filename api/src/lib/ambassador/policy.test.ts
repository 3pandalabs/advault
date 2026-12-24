import { describe, expect, it } from "vitest";
import {
  AMBASSADOR_POINTS_PER_QUALIFIED,
  cleanAmbassadorCode,
  cleanDeviceId,
  ipBurstFlag,
  isQualified,
  networkPrefix,
  paymentCounts,
  shouldTag,
  signupFlagReason,
} from "./policy.js";

const D = 86_400_000;
const t0 = new Date("2026-12-01T00:00:00Z");
const at = (days: number) => new Date(t0.getTime() + days * D);
const user = { ambassadorCode: "HELPER1", ambassadorFlag: false, createdAt: t0 };

describe("codes", () => {
  it("normalises and validates A-Z0-9, 4-20", () => {
    expect(cleanAmbassadorCode(" ab12cd ")).toBe("AB12CD");
    expect(cleanAmbassadorCode("ABCD")).toBe("ABCD");
    expect(cleanAmbassadorCode("ABC")).toBeNull();
    expect(cleanAmbassadorCode("A".repeat(20))).toBe("A".repeat(20));
    expect(cleanAmbassadorCode("A".repeat(21))).toBeNull();
    expect(cleanAmbassadorCode("AB-CD")).toBeNull();
    expect(cleanAmbassadorCode("AB CD")).toBeNull();
    expect(cleanAmbassadorCode(undefined)).toBeNull();
    expect(cleanAmbassadorCode(12345)).toBeNull();
  });
  it("fails open on a counter error, drops only a clear inactive", () => {
    expect(shouldTag("error")).toBe(true);
    expect(shouldTag({ active: true })).toBe(true);
    expect(shouldTag({ active: false })).toBe(false);
  });
  it("accepts only a random-looking device id", () => {
    expect(cleanDeviceId("abcdefghijklmnop")).toBe("abcdefghijklmnop");
    expect(cleanDeviceId("short")).toBeNull();
    expect(cleanDeviceId("has spaces in it here!!")).toBeNull();
    expect(cleanDeviceId(null)).toBeNull();
  });
});

describe("networks", () => {
  it("takes the /24 of IPv4 and the /48 of IPv6, never the address", () => {
    expect(networkPrefix("203.0.113.77")).toBe("203.0.113.0/24");
    expect(networkPrefix("::ffff:203.0.113.5")).toBe("203.0.113.0/24");
    expect(networkPrefix("2001:db8:abcd:12::1")).toBe("2001:db8:abcd::/48");
    expect(networkPrefix("2001:0db8:abcd:0012:0000:0000:0000:0001")).toBe("2001:db8:abcd::/48");
    expect(networkPrefix("999.1.1.1")).toBeNull();
    expect(networkPrefix("nonsense")).toBeNull();
    expect(networkPrefix(null)).toBeNull();
  });
});

describe("fraud flags", () => {
  it("more than 3 sign-ups per code per network: the 4th is flagged", () => {
    expect(ipBurstFlag(2)).toBe(false);
    expect(ipBurstFlag(3)).toBe(true);
  });
  it("same device wins, and unreferred sign-ups are never flagged", () => {
    expect(signupFlagReason({ referred: true, earlierAccountsOnDevice: 1, earlierBurstSignups: 5 })).toBe("same_device");
    expect(signupFlagReason({ referred: true, earlierAccountsOnDevice: 0, earlierBurstSignups: 3 })).toBe("ip_burst");
    expect(signupFlagReason({ referred: true, earlierAccountsOnDevice: 0, earlierBurstSignups: 0 })).toBeNull();
    expect(signupFlagReason({ referred: false, earlierAccountsOnDevice: 4, earlierBurstSignups: 9 })).toBeNull();
  });
});

describe("qualified", () => {
  const now = at(60);
  it("pays within 30 days, not refunded, past the 14-day hold", () => {
    expect(isQualified(user, [{ paidAt: at(5), refundedAt: null }], now)).toBe(true);
    expect(isQualified(user, [{ paidAt: at(30), refundedAt: null }], now)).toBe(true);
  });
  it("a payment after day 30 does not count", () => {
    expect(isQualified(user, [{ paidAt: at(31), refundedAt: null }], now)).toBe(false);
  });
  it("a refund inside 14 days cancels it; a later refund does not", () => {
    expect(isQualified(user, [{ paidAt: at(5), refundedAt: at(10) }], now)).toBe(false);
    expect(isQualified(user, [{ paidAt: at(5), refundedAt: at(19) }], now)).toBe(false);
    expect(isQualified(user, [{ paidAt: at(5), refundedAt: at(20) }], now)).toBe(true);
  });
  it("waits out the 14-day refund period before counting", () => {
    expect(isQualified(user, [{ paidAt: at(50), refundedAt: null }], at(55))).toBe(false);
    expect(isQualified({ ...user, createdAt: at(40) }, [{ paidAt: at(50), refundedAt: null }], at(64))).toBe(true);
  });
  it("flagged or untagged users never count", () => {
    const p = [{ paidAt: at(5), refundedAt: null }];
    expect(isQualified({ ...user, ambassadorFlag: true }, p, now)).toBe(false);
    expect(isQualified({ ...user, ambassadorCode: null }, p, now)).toBe(false);
    expect(isQualified(user, [], now)).toBe(false);
  });
  it("a payment before sign-up is not valid", () => {
    expect(paymentCounts(user, { paidAt: at(-1), refundedAt: null })).toBe(false);
  });
  it("is 20 points per qualified customer", () => {
    expect(AMBASSADOR_POINTS_PER_QUALIFIED).toBe(20);
  });
});
