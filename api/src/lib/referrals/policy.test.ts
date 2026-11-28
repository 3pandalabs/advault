import { describe, expect, it } from "vitest";
import { REFERRAL_PROGRAM } from "./config.js";
import {
  addMonthsUtc,
  afterRefund,
  commissionMinor,
  csvField,
  generateCode,
  inCommissionWindow,
  insideHold,
  meetsMinimum,
  monthRange,
  needsW9,
  netRevenueMinor,
  normalizeCode,
  payableAt,
  payoutEmailProblem,
  selfReferral,
  stripeRefsOf,
} from "./policy.js";
import { stripeEventFacts, stripeReversalOf } from "./stripeEvent.js";

describe("config", () => {
  it("is the reviewed default: 20% for 12 months, 30-day hold, $25 minimum, $600 W-9", () => {
    expect(REFERRAL_PROGRAM).toMatchObject({ rateBps: 2000, months: 12, holdDays: 30, minPayoutMinor: 2500, w9ThresholdMinor: 60000, currency: "USD" });
  });
});

describe("codes", () => {
  it("generates 8 unambiguous characters", () => {
    const c = generateCode((n) => new Uint8Array(n).map((_, i) => i * 37));
    expect(c).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
  });
  it("normalizes case and refuses junk", () => {
    expect(normalizeCode(" abcd2345 ")).toBe("ABCD2345");
    expect(normalizeCode("ab")).toBeNull();
    expect(normalizeCode("abc-1234")).toBeNull();
    expect(normalizeCode(42)).toBeNull();
  });
});

describe("self-referral", () => {
  const partner = { userId: "p", email: "owner@acme-plumbing.com" };
  it("blocks the same user", () => {
    expect(selfReferral(partner, { userId: "p", email: "other@x.com" })).toBe("same_user");
  });
  it("blocks the same company domain", () => {
    expect(selfReferral(partner, { userId: "c", email: "Second@ACME-plumbing.com" })).toBe("same_domain");
  });
  it("allows two different people on free mail", () => {
    expect(selfReferral({ userId: "p", email: "a@gmail.com" }, { userId: "c", email: "b@gmail.com" })).toBeNull();
    expect(selfReferral({ userId: "p", email: "a@outlook.com" }, { userId: "c", email: "b@outlook.com" })).toBeNull();
  });
  it("allows different domains", () => {
    expect(selfReferral(partner, { userId: "c", email: "x@bakery.com" })).toBeNull();
  });
});

describe("commission math", () => {
  it("is 20% of OUR revenue, never of the ad budget", () => {
    // AdVault "$55 a month": $20 plan + $35 budget in one charge.
    const revenue = netRevenueMinor(5_500, 3_500);
    expect(revenue).toBe(2_000);
    expect(commissionMinor(revenue)).toBe(400);
    // A pure top-up is all budget: nothing.
    expect(commissionMinor(netRevenueMinor(5_000, 5_000))).toBe(0);
    // $10 ad: all ours.
    expect(commissionMinor(1_000)).toBe(200);
  });
  it("rounds down to the cent and never goes negative", () => {
    expect(commissionMinor(999)).toBe(199);
    expect(commissionMinor(-5)).toBe(0);
    expect(netRevenueMinor(1_000, 2_000)).toBe(0);
  });
  it("caps at 12 months from the first paid payment", () => {
    const first = new Date("2026-01-31T10:00:00Z");
    expect(inCommissionWindow(null, first)).toBe(true);
    expect(inCommissionWindow(first, new Date("2026-12-31T09:59:59Z"))).toBe(true);
    expect(inCommissionWindow(first, new Date("2027-01-31T10:00:00Z"))).toBe(false);
    expect(addMonthsUtc(first, 1).toISOString()).toBe("2026-02-28T10:00:00.000Z");
  });
  it("holds for 30 days", () => {
    const paid = new Date("2026-11-01T00:00:00Z");
    const at = payableAt(paid);
    expect(at.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(insideHold({ status: "pending", payableAt: at }, new Date("2026-11-30T23:59:59Z"))).toBe(true);
    expect(insideHold({ status: "pending", payableAt: at }, at)).toBe(false);
    expect(insideHold({ status: "paid", payableAt: at }, paid)).toBe(false);
  });
  it("refunds take the ad budget first, then our revenue", () => {
    const c = { grossMinor: 5_500, revenueMinor: 2_000, rateBps: 2000 };
    expect(afterRefund(c, 3_500)).toEqual({ refundedRevenueMinor: 0, amountMinor: 400 });
    expect(afterRefund(c, 4_500)).toEqual({ refundedRevenueMinor: 1_000, amountMinor: 200 });
    expect(afterRefund(c, 5_500)).toEqual({ refundedRevenueMinor: 2_000, amountMinor: 0 });
    expect(afterRefund({ grossMinor: 1_000, revenueMinor: 1_000, rateBps: 2000 }, 1_000).amountMinor).toBe(0);
  });
});

describe("payouts", () => {
  it("minimum and W-9 flag", () => {
    expect(meetsMinimum(2_499)).toBe(false);
    expect(meetsMinimum(2_500)).toBe(true);
    expect(needsW9({ totalMinor: 10_000, paidThisYearMinor: 49_999 })).toBe(false);
    expect(needsW9({ totalMinor: 10_000, paidThisYearMinor: 50_000 })).toBe(true);
  });
  it("month range", () => {
    expect(monthRange("2026-12")).toEqual({ start: new Date("2026-12-01T00:00:00Z"), end: new Date("2027-01-01T00:00:00Z") });
    expect(monthRange("2026-13")).toBeNull();
  });
  it("payout email is optional and only an email", () => {
    expect(payoutEmailProblem("")).toBeNull();
    expect(payoutEmailProblem("me@paypal.example")).toBeNull();
    expect(payoutEmailProblem("021000021 12345678")).not.toBeNull();
  });
  it("CSV fields are quoted and never formulas", () => {
    expect(csvField('a,"b"')).toBe('"a,""b"""');
    expect(csvField("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvField(null)).toBe("");
  });
});

describe("Stripe ids", () => {
  it("collects the ids a refund or dispute can name, across API versions", () => {
    expect(stripeRefsOf({ id: "cs_1", payment_intent: "pi_1", invoice: null })).toEqual(["cs_1", "pi_1"]);
    expect(
      stripeRefsOf({ id: "in_1", charge: "ch_1", payments: { data: [{ payment: { payment_intent: "pi_2" } }] } }),
    ).toEqual(["ch_1", "in_1", "pi_2"]);
    expect(stripeRefsOf({ id: "dp_1", charge: { id: "ch_9" }, payment_intent: "pi_9" })).toEqual(["ch_9", "pi_9"]);
  });
  it("reads event id and the test-mode tag", () => {
    expect(stripeEventFacts({ id: "evt_1", data: { object: { id: "cs_1", metadata: { test_mode: "1" } } } })).toEqual({
      stripeEventId: "evt_1",
      stripeRefs: ["cs_1"],
      testMode: true,
    });
  });
  it("knows refunds and disputes", () => {
    expect(stripeReversalOf({ type: "charge.refunded", data: { object: { id: "ch_1", payment_intent: "pi_1", amount_refunded: 300 } } })).toEqual({
      kind: "refund",
      stripeRefs: ["ch_1", "pi_1"],
      amountRefundedMinor: 300,
    });
    expect(stripeReversalOf({ type: "charge.dispute.created", data: { object: { id: "dp_1", charge: "ch_1" } } })?.kind).toBe("dispute");
    expect(stripeReversalOf({ type: "invoice.paid", data: { object: {} } })).toBeNull();
  });
});
