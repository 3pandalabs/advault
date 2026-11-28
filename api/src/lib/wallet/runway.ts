// How long an ad budget lasts, and when it counts as "running low"
// (2026-11-19, top-up-first model). Pure: no db, no fetch. Mirrored for the
// browser in web/src/lib/budget.ts (daysOfBudget, TOPUP_PRESETS_CENTS).
//
// The customer tops up a prepaid balance and the campaign runs ALWAYS ON at
// its daily budget until the balance runs out (render/spendSync.ts pauses it,
// a top-up resumes it: lib/billing/resume.ts). These helpers turn that into
// the plain sentences the dashboard shows: "Your $50 lasts about 10 days at
// $5 a day", "about 2 days left".

import type { Currency } from "../pricing/index.js";
import { OVERSPEND_FACTOR } from "../schedule/spread.js";

/** Top-up presets (minor units). The first is also the smallest custom amount. */
export const TOPUP_PRESETS_MINOR: Record<Currency, number[]> = {
  USD: [3_500, 5_000, 10_000],
  INR: [200_000, 500_000, 1_000_000],
};

export function minTopupMinor(currency: Currency): number {
  return TOPUP_PRESETS_MINOR[currency]?.[0] ?? TOPUP_PRESETS_MINOR.USD[0]!;
}

/**
 * Whole days a balance lasts at a daily budget: floor(balance / daily), at
 * least 1 while there is any money left (a $3 balance on a $5/day ad still
 * runs today). 0 when the balance is gone or there is no daily budget.
 */
export function daysOfBudget(balanceMinor: number, dailyMinor: number): number {
  if (balanceMinor <= 0 || dailyMinor <= 0) return 0;
  return Math.max(1, Math.floor(balanceMinor / dailyMinor));
}

/** "Running low" floor besides two days of budget: $10 / ₹1,000. */
const LOW_FLOOR_MINOR: Record<Currency, number> = { USD: 1_000, INR: 100_000 };

/** Days of budget under which the balance counts as low. */
export const LOW_BALANCE_DAYS = 2;

/** Low below max(2 days of the daily budget, $10). */
export function lowBalanceThresholdMinor(dailyMinor: number, currency: Currency): number {
  return Math.max(dailyMinor * LOW_BALANCE_DAYS, LOW_FLOOR_MINOR[currency] ?? LOW_FLOOR_MINOR.USD);
}

/** Money left, but less than the low threshold. A zero balance is "empty", not low. */
export function isLowBalance(balanceMinor: number, dailyMinor: number, currency: Currency): boolean {
  if (dailyMinor <= 0 || balanceMinor <= 0) return false;
  return balanceMinor < lowBalanceThresholdMinor(dailyMinor, currency);
}

/**
 * One alert per low-balance episode. `alertedAt` is campaigns.low_balance_alerted_at:
 * set when we alerted, cleared once the balance is healthy again (a top-up),
 * so the next dip alerts again.
 *   alert — low now and not yet alerted this episode: send, then set alertedAt
 *   clear — healthy again with alertedAt still set: clear it
 *   none  — nothing to do
 */
export function lowBalanceEpisode(args: { low: boolean; alertedAt: Date | null }): "alert" | "clear" | "none" {
  if (args.low) return args.alertedAt ? "none" : "alert";
  return args.alertedAt ? "clear" : "none";
}

export type BudgetState =
  /** No live (or paused-for-funds) platform-funded campaign: nothing to warn about. */
  | "idle"
  | "ok"
  /** Live, and under the low threshold. */
  | "low"
  /**
   * Money is left, but a campaign is paused for funds: the balance is under
   * the 2x headroom a scheduled ad needs (lib/schedule/spread.ts). Not "ran
   * out" (2026-11-28: $29.29 left, banner said the budget ran out).
   */
  | "protecting"
  /** The balance is gone (<= 0) with a live or paused-for-funds campaign. */
  | "empty";

/**
 * The account-wide budget picture for the dashboard banner. The wallet is
 * shared by all of the advertiser's campaigns, so days left uses the SUM of
 * the live campaigns' daily budgets.
 */
export function budgetState(args: {
  balanceMinor: number;
  currency: Currency;
  /** Sum of daily budgets of live, platform-funded campaigns. */
  liveDailyMinor: number;
  /** Platform-funded campaigns currently paused because the money ran out. */
  pausedForFunds: number;
}): { state: BudgetState; daysLeft: number | null } {
  const { balanceMinor, currency, liveDailyMinor, pausedForFunds } = args;
  if (liveDailyMinor <= 0 && pausedForFunds <= 0) return { state: "idle", daysLeft: null };
  const daysLeft = daysOfBudget(balanceMinor, liveDailyMinor);
  if (balanceMinor <= 0) return { state: "empty", daysLeft };
  if (pausedForFunds > 0) return { state: "protecting", daysLeft };
  if (isLowBalance(balanceMinor, liveDailyMinor, currency)) return { state: "low", daysLeft };
  return { state: "ok", daysLeft };
}

// ---------------------------------------------------------------------------
// Pause and resume for funds: ONE rule, applied the same way by the hourly
// spend sync (render/spendSync.ts), the resume sweep (lib/billing/resume.ts)
// and the owner's own Resume button (routes/campaignRunState.ts).
//
// Pause: a SCHEDULED live campaign needs balance >= OVERSPEND_FACTOR (2) x
// the daily budgets of EVERY live campaign sharing the wallet, because Google
// may spend 2x on a serving day before the hourly sync sees it. Any campaign
// pauses at a balance <= 0. Only as many campaigns pause as it takes to get
// back over 2x (2026-11-28: three $5 ads at $29.29 paused two; one was enough).
//
// Resume: a campaign restarts only if afterwards
//   balance >= OVERSPEND_FACTOR x (already-live daily) + fundedDays x (restarted daily)
// fundedDays is MIN_FUNDED_DAYS (3), the launch guard's cover, so with nothing
// else live this is the old "3 days of its own budget" rule. The extra day per
// restarted campaign is the hysteresis: the pause rule cannot fire again until
// at least one more day of that budget has been spent, so nothing flaps.
// ---------------------------------------------------------------------------

/** Balance a resume needs: 2x what is already live + fundedDays x what restarts. */
export function resumeRequiredMinor(args: {
  liveDailyMinor: number;
  resumingDailyMinor: number;
  fundedDays: number;
}): number {
  return OVERSPEND_FACTOR * Math.max(0, args.liveDailyMinor) + args.fundedDays * Math.max(0, args.resumingDailyMinor);
}

/**
 * Which live campaigns the spend sync pauses for funds, given the balance
 * AFTER this run's debits.
 *
 * - Balance <= 0: every live campaign (the money is gone).
 * - Otherwise only scheduled campaigns ever pause (an always-on campaign
 *   runs to an empty wallet, as before), one at a time, until
 *   balance >= 2 x the remaining live daily total, and no more.
 * - Which one first (deterministic): the biggest daily budget (frees the most
 *   headroom, so the fewest ads stop), then the most recently launched (the
 *   ad that has run longest keeps running), then id.
 */
export function campaignsToPauseForFunds<
  T extends { id: string; dailyMinor: number; scheduled: boolean; launchedAt: Date | null },
>(args: { balanceMinor: number; live: T[] }): T[] {
  if (args.balanceMinor <= 0) return [...args.live];
  let total = args.live.reduce((sum, c) => sum + Math.max(0, c.dailyMinor), 0);
  const order = args.live
    .filter((c) => c.scheduled)
    .sort(
      (a, b) =>
        b.dailyMinor - a.dailyMinor ||
        (b.launchedAt?.getTime() ?? 0) - (a.launchedAt?.getTime() ?? 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  const out: T[] = [];
  for (const c of order) {
    if (args.balanceMinor >= OVERSPEND_FACTOR * total) break;
    out.push(c);
    total -= Math.max(0, c.dailyMinor);
  }
  return out;
}

/**
 * Which paused-for-funds campaigns a balance can restart, in the order given,
 * by the resume rule above: `liveDailyMinor` (campaigns already running on
 * the wallet) counts too, so a restart can never put the account straight
 * back under the pause threshold. A campaign whose run already ended
 * (`endsOn` before today, UTC) stays paused: Google has stopped it for good.
 */
export function campaignsToResume<T extends { dailyMinor: number; endsOn: string | null }>(args: {
  balanceMinor: number;
  candidates: T[];
  fundedDays: number;
  todayIso: string;
  /** Sum of daily budgets of the wallet's campaigns that are already live. */
  liveDailyMinor?: number;
}): T[] {
  const live = args.liveDailyMinor ?? 0;
  const out: T[] = [];
  let committed = 0;
  for (const c of args.candidates) {
    if (c.endsOn && c.endsOn < args.todayIso) continue;
    if (c.dailyMinor <= 0) continue;
    const required = resumeRequiredMinor({
      liveDailyMinor: live,
      resumingDailyMinor: committed + c.dailyMinor,
      fundedDays: args.fundedDays,
    });
    if (args.balanceMinor < required) continue;
    committed += c.dailyMinor;
    out.push(c);
  }
  return out;
}
