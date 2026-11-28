import { describe, expect, it } from "vitest";
import {
  budgetState,
  campaignsToPauseForFunds,
  campaignsToResume,
  resumeRequiredMinor,
  daysOfBudget,
  isLowBalance,
  lowBalanceEpisode,
  lowBalanceThresholdMinor,
  minTopupMinor,
  TOPUP_PRESETS_MINOR,
} from "./runway.js";

describe("daysOfBudget", () => {
  it("floors balance / daily", () => {
    expect(daysOfBudget(5_000, 500)).toBe(10);
    expect(daysOfBudget(3_500, 500)).toBe(7);
    expect(daysOfBudget(5_400, 500)).toBe(10);
  });
  it("is at least 1 while money is left", () => {
    expect(daysOfBudget(300, 500)).toBe(1);
    expect(daysOfBudget(1, 500)).toBe(1);
  });
  it("is 0 with no money or no budget", () => {
    expect(daysOfBudget(0, 500)).toBe(0);
    expect(daysOfBudget(-200, 500)).toBe(0);
    expect(daysOfBudget(5_000, 0)).toBe(0);
  });
});

describe("top-up presets", () => {
  it("are $35 / $50 / $100 and the smallest is the minimum", () => {
    expect(TOPUP_PRESETS_MINOR.USD).toEqual([3_500, 5_000, 10_000]);
    expect(minTopupMinor("USD")).toBe(3_500);
  });
});

describe("low balance", () => {
  it("threshold is the larger of 2 days and $10", () => {
    expect(lowBalanceThresholdMinor(500, "USD")).toBe(1_000);
    expect(lowBalanceThresholdMinor(800, "USD")).toBe(1_600);
    expect(lowBalanceThresholdMinor(100, "USD")).toBe(1_000);
  });
  it("is low under the threshold but not at zero (that is empty)", () => {
    expect(isLowBalance(999, 500, "USD")).toBe(true);
    expect(isLowBalance(1_000, 500, "USD")).toBe(false);
    expect(isLowBalance(0, 500, "USD")).toBe(false);
    expect(isLowBalance(1_500, 800, "USD")).toBe(true);
    expect(isLowBalance(500, 0, "USD")).toBe(false);
  });
  it("alerts once per episode and re-arms after recovery", () => {
    const t = new Date();
    expect(lowBalanceEpisode({ low: true, alertedAt: null })).toBe("alert");
    expect(lowBalanceEpisode({ low: true, alertedAt: t })).toBe("none");
    expect(lowBalanceEpisode({ low: false, alertedAt: t })).toBe("clear");
    expect(lowBalanceEpisode({ low: false, alertedAt: null })).toBe("none");
  });
});

describe("budgetState", () => {
  it("idle with nothing running", () => {
    expect(budgetState({ balanceMinor: 5_000, currency: "USD", liveDailyMinor: 0, pausedForFunds: 0 })).toEqual({
      state: "idle",
      daysLeft: null,
    });
  });
  it("ok / low / empty for a live campaign", () => {
    expect(budgetState({ balanceMinor: 5_000, currency: "USD", liveDailyMinor: 500, pausedForFunds: 0 })).toEqual({
      state: "ok",
      daysLeft: 10,
    });
    expect(budgetState({ balanceMinor: 900, currency: "USD", liveDailyMinor: 500, pausedForFunds: 0 })).toEqual({
      state: "low",
      daysLeft: 1,
    });
    expect(budgetState({ balanceMinor: 0, currency: "USD", liveDailyMinor: 500, pausedForFunds: 0 }).state).toBe("empty");
  });
  it("empty when a campaign is paused for funds", () => {
    expect(budgetState({ balanceMinor: 0, currency: "USD", liveDailyMinor: 0, pausedForFunds: 1 })).toEqual({
      state: "empty",
      daysLeft: 0,
    });
  });
  it("sums the shared wallet across live campaigns", () => {
    expect(budgetState({ balanceMinor: 5_000, currency: "USD", liveDailyMinor: 1_000, pausedForFunds: 0 }).daysLeft).toBe(5);
  });
});

describe("campaignsToResume", () => {
  const c = (id: string, dailyMinor: number, endsOn: string | null = null) => ({ id, dailyMinor, endsOn });
  it("needs fundedDays of cover for the running total", () => {
    const out = campaignsToResume({
      balanceMinor: 3_500,
      candidates: [c("a", 500), c("b", 1_000)],
      fundedDays: 3,
      todayIso: "2026-11-19",
    });
    expect(out.map((x) => x.id)).toEqual(["a"]);
  });
  it("refuses a top-up too small to cover the guard", () => {
    expect(campaignsToResume({ balanceMinor: 1_000, candidates: [c("a", 500)], fundedDays: 3, todayIso: "2026-11-19" })).toEqual([]);
  });
  it("skips a campaign whose run already ended", () => {
    const out = campaignsToResume({
      balanceMinor: 10_000,
      candidates: [c("a", 500, "2026-11-18"), c("b", 500, "2026-11-19")],
      fundedDays: 3,
      todayIso: "2026-11-19",
    });
    expect(out.map((x) => x.id)).toEqual(["b"]);
  });
});

describe("budgetState: protecting vs ran out (2026-11-28)", () => {
  it("is protecting, not empty, when an ad is paused for funds with money left", () => {
    expect(budgetState({ balanceMinor: 2_929, currency: "USD", liveDailyMinor: 1_000, pausedForFunds: 1 }).state).toBe(
      "protecting",
    );
    expect(budgetState({ balanceMinor: 2_929, currency: "USD", liveDailyMinor: 0, pausedForFunds: 2 }).state).toBe(
      "protecting",
    );
  });
  it("is empty only when the balance is gone", () => {
    expect(budgetState({ balanceMinor: 0, currency: "USD", liveDailyMinor: 1_000, pausedForFunds: 1 }).state).toBe("empty");
    expect(budgetState({ balanceMinor: -5, currency: "USD", liveDailyMinor: 0, pausedForFunds: 1 }).state).toBe("empty");
  });
  it("is ok again once nothing is paused for funds (after a manual resume)", () => {
    expect(budgetState({ balanceMinor: 2_929, currency: "USD", liveDailyMinor: 1_000, pausedForFunds: 0 }).state).toBe("ok");
  });
});

describe("campaignsToPauseForFunds (2026-11-28 cascade)", () => {
  const t = (iso: string) => new Date(iso);
  const ad = (id: string, launchedAt: string, dailyMinor = 500, scheduled = true) => ({
    id,
    dailyMinor,
    scheduled,
    launchedAt: t(launchedAt),
  });
  const three = [ad("restaurant", "2026-11-20"), ad("plumber", "2026-11-21"), ad("realestate", "2026-11-22")];

  it("today's case: three $5 ads at $29.29 pause ONE, the other two keep running", () => {
    const out = campaignsToPauseForFunds({ balanceMinor: 2_929, live: three });
    expect(out.map((c) => c.id)).toEqual(["realestate"]); // newest launch goes first
  });
  it("is the same whatever order the rows come in", () => {
    const a = campaignsToPauseForFunds({ balanceMinor: 2_929, live: [...three].reverse() });
    expect(a.map((c) => c.id)).toEqual(["realestate"]);
  });
  it("pauses nothing at 2x headroom", () => {
    expect(campaignsToPauseForFunds({ balanceMinor: 3_000, live: three })).toEqual([]);
  });
  it("pauses as many as needed, biggest budget first", () => {
    const live = [ad("a", "2026-11-20", 500), ad("b", "2026-11-21", 1_000), ad("c", "2026-11-22", 500)];
    // 2x total = 4,000; drop b (1,000) -> 2,000 <= 1,999? no -> drop c -> 1,000.
    expect(campaignsToPauseForFunds({ balanceMinor: 1_999, live }).map((c) => c.id)).toEqual(["b", "c"]);
    expect(campaignsToPauseForFunds({ balanceMinor: 2_000, live }).map((c) => c.id)).toEqual(["b"]);
  });
  it("never pauses an always-on ad while money is left; every ad at $0", () => {
    const live = [ad("always", "2026-11-20", 500, false), ad("sched", "2026-11-21", 500)];
    expect(campaignsToPauseForFunds({ balanceMinor: 100, live }).map((c) => c.id)).toEqual(["sched"]);
    expect(campaignsToPauseForFunds({ balanceMinor: 0, live }).map((c) => c.id)).toEqual(["always", "sched"]);
  });
});

describe("resume matches pause (no flap)", () => {
  const c = (id: string, dailyMinor = 500) => ({ id, dailyMinor, endsOn: null });
  it("counts the ads already live: $29.29 with two $5 ads running cannot restart a third", () => {
    expect(
      campaignsToResume({ balanceMinor: 2_929, liveDailyMinor: 1_000, candidates: [c("x")], fundedDays: 3, todayIso: "2026-11-28" }),
    ).toEqual([]);
    expect(resumeRequiredMinor({ liveDailyMinor: 1_000, resumingDailyMinor: 500, fundedDays: 3 })).toBe(3_500);
  });
  it("whatever it resumes, the pause rule does not fire straight after", () => {
    for (let balance = 0; balance <= 10_000; balance += 37) {
      for (const liveDaily of [0, 500, 1_000, 1_500]) {
        const resumed = campaignsToResume({
          balanceMinor: balance,
          liveDailyMinor: liveDaily,
          candidates: [c("x"), c("y"), c("z", 1_000)],
          fundedDays: 3,
          todayIso: "2026-11-28",
        });
        if (resumed.length === 0) continue; // nothing restarted: the pause rule is the live ads' business
        const live = [
          ...(liveDaily > 0 ? [{ id: "live", dailyMinor: liveDaily, scheduled: true, launchedAt: new Date(0) }] : []),
          ...resumed.map((r) => ({ id: r.id, dailyMinor: r.dailyMinor, scheduled: true, launchedAt: new Date() })),
        ];
        expect(campaignsToPauseForFunds({ balanceMinor: balance, live })).toEqual([]);
      }
    }
  });
  it("keeps a day of hysteresis: one more day of the restarted budget before it can pause again", () => {
    const [r] = campaignsToResume({ balanceMinor: 3_500, liveDailyMinor: 1_000, candidates: [c("x")], fundedDays: 3, todayIso: "2026-11-28" });
    expect(r?.id).toBe("x");
    // Live total now 1,500; pause line 3,000; 3,500 - 3,000 = 500 = one day of x.
    const live = ["a", "b", "x"].map((id) => ({ id, dailyMinor: 500, scheduled: true, launchedAt: new Date() }));
    expect(campaignsToPauseForFunds({ balanceMinor: 3_000, live })).toEqual([]);
    expect(campaignsToPauseForFunds({ balanceMinor: 2_999, live })).toHaveLength(1);
  });
});

describe("times shown estimate", () => {
  it("is estimateReach for the amount, rounded to 500", async () => {
    const { timesShownEstimate } = await import("./topupEstimate.js");
    expect(timesShownEstimate(5_000, "USD")).toEqual({ low: 8_500, high: 16_500 });
    // The FAQ's $35 figure.
    expect(timesShownEstimate(3_500, "USD")).toEqual({ low: 6_000, high: 11_500 });
    expect(timesShownEstimate(0, "USD")).toEqual({ low: 0, high: 0 });
  });
});
