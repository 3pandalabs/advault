import { and, eq, isNotNull, ne } from "drizzle-orm";
import { db } from "../../db/index.js";
import { adAccounts, campaigns, users } from "../../db/schema.js";
import { metaDailyMinor } from "../metaAds/policy.js";
import { getBalance } from "./index.js";
import { campaignsToPauseForFunds } from "./runway.js";

// ONE wallet, two platforms (2026-12-20, Meta for customers PR 2).
//
// The wallet is shared by YouTube (Google) and Facebook/Instagram (Meta), so
// "is there enough money to keep running?" is ONE decision over the live daily
// budgets of BOTH platforms. This is the shared decision; the hourly Google
// spend sync (render/spendSync.ts) keeps its own Google-only pause untouched.
//
// SHIPS LOG-ONLY: mode "log-only" (default, META_WALLET_ENFORCE) computes the
// decision and returns what it WOULD pause, and calls nothing. Only mode "on"
// calls pauseGoogle / pauseMeta. Do not switch it on before the resume sweep
// (lib/billing/resume.ts) counts Meta too, or the Google resume would restart
// what this paused.

export type Platform = "google" | "meta";

export type WalletCampaign = {
  campaignId: string;
  platform: Platform;
  dailyMinor: number;
  scheduled: boolean;
  launchedAt: Date | null;
};

/** Pure: which live (campaign, platform) entries pause for this balance. Same rule as Google alone (runway.ts). */
export function combinedPausePlan(args: { balanceMinor: number; live: WalletCampaign[] }): WalletCampaign[] {
  return campaignsToPauseForFunds({
    balanceMinor: args.balanceMinor,
    live: args.live.map((c) => ({ ...c, id: `${c.platform}:${c.campaignId}`, dailyMinor: c.dailyMinor })),
  }).map(({ id: _id, ...rest }) => rest as unknown as WalletCampaign);
}

/** The user's live platform-funded campaigns on both platforms (customer wallets only, never internal/admin owners on Meta). */
export async function liveWalletCampaigns(userId: string): Promise<WalletCampaign[]> {
  const google = await db
    .select({ c: campaigns })
    .from(campaigns)
    .innerJoin(adAccounts, eq(campaigns.adAccountId, adAccounts.id))
    .where(
      and(
        eq(campaigns.userId, userId),
        eq(campaigns.status, "live"),
        eq(adAccounts.billingMode, "platform"),
        isNotNull(campaigns.googleCampaignResourceName),
        isNotNull(adAccounts.customerId),
      ),
    );
  const meta = await db
    .select({ c: campaigns })
    .from(campaigns)
    .innerJoin(users, eq(users.id, campaigns.userId))
    .where(and(eq(campaigns.userId, userId), eq(campaigns.metaStatus, "live"), isNotNull(campaigns.metaCampaignId), eq(users.metaAdsEnabled, true), eq(users.isInternal, false), ne(users.role, "admin")));
  return [
    ...google.map(({ c }) => ({
      campaignId: c.id,
      platform: "google" as const,
      dailyMinor: c.dailyBudgetCents,
      scheduled: c.adSchedule != null,
      launchedAt: c.launchedAt ?? c.createdAt,
    })),
    // Meta has no schedule spread, so every live Meta entry takes part in the
    // 2x headroom rule (Meta can overspend a day too; design doc section 2).
    ...meta.map(({ c }) => ({
      campaignId: c.id,
      platform: "meta" as const,
      dailyMinor: metaDailyMinor(c),
      scheduled: true,
      launchedAt: c.metaLaunchedAt ?? c.launchedAt ?? c.createdAt,
    })),
  ];
}

/** Users that have a live customer campaign on Meta. */
export async function usersWithLiveMeta(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ userId: campaigns.userId })
    .from(campaigns)
    .innerJoin(users, eq(users.id, campaigns.userId))
    .where(and(eq(campaigns.metaStatus, "live"), isNotNull(campaigns.metaCampaignId), eq(users.metaAdsEnabled, true), eq(users.isInternal, false), ne(users.role, "admin")));
  return rows.map((r) => r.userId);
}

export type EnforceResult = {
  mode: "log-only" | "on";
  balanceMinor: number;
  /** What the combined rule says to pause (both platforms). */
  wouldPause: WalletCampaign[];
  /** Entries actually paused (mode "on" only). */
  paused: WalletCampaign[];
  failed: WalletCampaign[];
};

export async function enforceWallet(args: {
  userId: string;
  mode: "log-only" | "on";
  pause: (entry: WalletCampaign) => Promise<void>;
  log?: (msg: string, extra?: unknown) => void;
}): Promise<EnforceResult> {
  const log = args.log ?? (() => {});
  const balanceMinor = (await getBalance(args.userId))?.balanceMinor ?? 0;
  const live = await liveWalletCampaigns(args.userId);
  const wouldPause = combinedPausePlan({ balanceMinor, live });
  const result: EnforceResult = { mode: args.mode, balanceMinor, wouldPause, paused: [], failed: [] };
  if (wouldPause.length > 0) {
    log(args.mode === "on" ? "pausing for funds across platforms" : "LOG-ONLY: would pause for funds across platforms", {
      userId: args.userId,
      balanceMinor,
      liveDailyMinor: live.reduce((s, c) => s + c.dailyMinor, 0),
      entries: wouldPause.map((c) => `${c.platform}:${c.campaignId}`),
    });
  }
  if (args.mode !== "on") return result;
  for (const entry of wouldPause) {
    try {
      await args.pause(entry);
      result.paused.push(entry);
    } catch (err) {
      result.failed.push(entry);
      log("FAILED TO PAUSE an out-of-funds campaign", { platform: entry.platform, campaignId: entry.campaignId, error: String(err) });
    }
  }
  return result;
}
