// node scripts/budget-banner-check.mjs: which ad-budget banner shows
// (web/src/lib/budgetBanner.ts). 2026-11-28: ads paused to keep Google's 2x
// headroom with $29.29 left showed "your ad budget ran out".
import assert from "node:assert";

const { budgetBannerKind, protectingMessage, walletAdCount } = await import("../src/lib/budgetBanner.ts");

let n = 0;
const eq = (a, b, msg) => {
  assert.deepStrictEqual(a, b, msg);
  n++;
};
const budget = (state, live, paused) => ({
  state,
  liveCampaignIds: live,
  pausedForFunds: paused.map((id) => ({ id, name: id })),
});

// Today's exact case: one of three $5 ads paused, $29.29 left.
const today = budget("protecting", ["a", "b"], ["c"]);
eq(budgetBannerKind({ budget: today, balanceMinor: 2_929 }), "protecting", "money left = protecting, not ran out");
eq(budgetBannerKind({ budget: today, balanceMinor: 2_929, campaignId: "c" }), "protecting", "campaign page of the paused ad");
eq(budgetBannerKind({ budget: today, balanceMinor: 2_929, campaignId: "a" }), null, "a running ad's page shows nothing");
eq(walletAdCount(today), 3, "three ads share the wallet");
eq(
  protectingMessage("$29.29", 3),
  "Paused to protect your budget — $29.29 isn't enough to safely run all 3 ads (Google can spend up to 2× a day on days your ad shows). Add more or pause one ad.",
  "copy, several ads",
);
assert.ok(protectingMessage("$8.00", 1).includes("your ad"), "copy, one ad");
assert.ok(!protectingMessage("$8.00", 1).includes("pause one ad"), "one ad: no 'pause one ad'");
n += 2;

// An older API still answering "empty" with money left: never "ran out".
eq(budgetBannerKind({ budget: budget("empty", [], ["c"]), balanceMinor: 2_929 }), "protecting", "old API state");

// Ran out = the balance is really gone.
eq(budgetBannerKind({ budget: budget("empty", [], ["c"]), balanceMinor: 0 }), "ran_out", "paused at $0");
eq(budgetBannerKind({ budget: budget("empty", ["a"], []), balanceMinor: 0 }), "ran_out", "live at $0, about to pause");
eq(budgetBannerKind({ budget: budget("empty", ["a"], []), balanceMinor: -50 }), "ran_out", "overdrawn");

// After a manual resume: nothing paused for funds = no paused banner.
eq(budgetBannerKind({ budget: budget("ok", ["a", "b"], []), balanceMinor: 2_929 }), null, "resumed, healthy");
eq(budgetBannerKind({ budget: budget("low", ["a"], []), balanceMinor: 900 }), "low", "low stays low");
eq(budgetBannerKind({ budget: budget("low", ["a"], []), balanceMinor: 900, campaignId: "z" }), null, "low, other campaign");
eq(budgetBannerKind({ budget: budget("idle", [], []), balanceMinor: 0 }), null, "idle");
eq(budgetBannerKind({ budget: undefined, balanceMinor: 0 }), null, "no budget picture");

console.log(`budget-banner-check: ${n} checks passed`);
