// Which ad-budget banner to show (BudgetBanner.tsx). Pure, no imports, so
// `node scripts/budget-banner-check.mjs` can test it.
//
// 2026-11-28: the spend sync paused ads to keep 2x headroom with $29.29 still
// in the account, and the banner said "your ad budget ran out". Now:
//   ran_out    — the balance is gone (<= 0) and an ad is paused for funds or live
//   protecting — an ad is paused for funds but money is left: the balance is
//                under the 2x a day Google may spend on a serving day
//   low        — live and under the low threshold
//   null       — nothing to say. No ad paused for funds = no paused banner.

export type BudgetPicture = {
  state: "idle" | "ok" | "low" | "protecting" | "empty";
  liveCampaignIds: string[];
  pausedForFunds: { id: string; name: string }[];
};

export type BudgetBannerKind = "ran_out" | "protecting" | "low" | null;

export function budgetBannerKind(args: {
  budget: BudgetPicture | null | undefined;
  balanceMinor: number;
  /** Campaign page: only that campaign counts. Dashboard: any. */
  campaignId?: string;
}): BudgetBannerKind {
  const b = args.budget;
  if (!b) return null;
  const { campaignId } = args;
  const paused = campaignId ? b.pausedForFunds.some((c) => c.id === campaignId) : b.pausedForFunds.length > 0;
  const live = campaignId ? b.liveCampaignIds.includes(campaignId) : b.liveCampaignIds.length > 0;
  const gone = args.balanceMinor <= 0;
  if (paused) return gone ? "ran_out" : "protecting";
  if (live && gone) return "ran_out";
  if (live && b.state === "low") return "low";
  return null;
}

/** How many ads share the wallet right now (live + waiting for funds). */
export function walletAdCount(budget: BudgetPicture | null | undefined): number {
  if (!budget) return 0;
  return budget.liveCampaignIds.length + budget.pausedForFunds.length;
}

/** The "paused to protect your budget" sentence. `balance` is already formatted. */
export function protectingMessage(balance: string, adCount: number): string {
  if (adCount <= 1) {
    return `Paused to protect your budget — ${balance} isn't enough to safely run your ad (Google can spend up to 2× a day on days your ad shows). Add more to restart it.`;
  }
  return `Paused to protect your budget — ${balance} isn't enough to safely run all ${adCount} ads (Google can spend up to 2× a day on days your ad shows). Add more or pause one ad.`;
}
