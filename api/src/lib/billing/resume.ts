import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { adAccounts, campaigns } from "../../db/schema.js";
import { enableCampaign, isMccConfigured, mccAccessToken } from "../googleAds/mcc.js";
import { getBalance, MIN_FUNDED_DAYS } from "../wallet/index.js";
import { campaignsToResume, resumeRequiredMinor } from "../wallet/runway.js";
import { mayRestart } from "../spendApproval/index.js";
import { planAllowsRunningFor } from "../planBilling/index.js";

// A top-up restarts what an empty wallet stopped (2026-11-19).
//
// render/spendSync.ts pauses a platform-funded campaign at Google when the
// balance hits zero and sets `paused_for_funds_at`. Until now nothing ever
// switched it back on: the customer topped up, the card unfroze, and the ad
// stayed paused with no button anywhere to restart it (they have no Google
// access). Called from the top-up webhook (immediately) and from the spend
// sync every hour (backstop for a failed Google call).
//
// Only campaigns WE paused for funds are touched — never one paused for any
// other reason — and only by the resume rule in lib/wallet/runway.ts: the
// campaigns ALREADY live on the wallet count too (2x their daily), plus
// MIN_FUNDED_DAYS of each restarted one. Before 2026-11-28 the live ones were
// ignored, so a restart could put the account straight back under the spend
// sync's pause threshold and the ad flapped on and off every hour.

/**
 * Sum of daily budgets of the user's LIVE platform-funded campaigns (the ones
 * the wallet is paying for right now), optionally leaving one out.
 */
export async function liveWalletDailyMinor(userId: string, exceptCampaignId?: string): Promise<{ dailyMinor: number; count: number }> {
  const [row] = await db
    .select({
      dailyMinor: sql<number>`coalesce(sum(${campaigns.dailyBudgetCents}), 0)::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(campaigns)
    .innerJoin(adAccounts, eq(campaigns.adAccountId, adAccounts.id))
    .where(
      and(
        eq(campaigns.userId, userId),
        eq(campaigns.status, "live"),
        eq(adAccounts.billingMode, "platform"),
        exceptCampaignId ? ne(campaigns.id, exceptCampaignId) : undefined,
      ),
    );
  return { dailyMinor: Number(row?.dailyMinor ?? 0), count: Number(row?.count ?? 0) };
}

/**
 * The owner's Resume button on a wallet-funded campaign: the same rule as the
 * sweep, so a resume the next hourly sync would undo is refused up front.
 */
export async function resumeFundsCheck(
  userId: string,
  campaign: { id: string; dailyBudgetCents: number },
): Promise<
  | { ok: true }
  | { ok: false; balanceMinor: number; requiredMinor: number; shortfallMinor: number; otherLiveCount: number }
> {
  const balance = (await getBalance(userId))?.balanceMinor ?? 0;
  const others = await liveWalletDailyMinor(userId, campaign.id);
  const required = resumeRequiredMinor({
    liveDailyMinor: others.dailyMinor,
    resumingDailyMinor: campaign.dailyBudgetCents,
    fundedDays: MIN_FUNDED_DAYS,
  });
  if (balance >= required) return { ok: true };
  return {
    ok: false,
    balanceMinor: balance,
    requiredMinor: required,
    shortfallMinor: required - balance,
    otherLiveCount: others.count,
  };
}

function log(msg: string, extra?: unknown): void {
  console.log(JSON.stringify({ job: "resume-funded", msg, extra: extra ?? undefined }));
}

/** Restarts this user's paused-for-funds campaigns the balance can cover. Never throws. */
export async function resumeFundedCampaigns(userId: string): Promise<number> {
  try {
    if (!isMccConfigured()) return 0;
    const found = await db
      .select({
        id: campaigns.id,
        dailyMinor: campaigns.dailyBudgetCents,
        endsOn: campaigns.endsOn,
        resourceName: campaigns.googleCampaignResourceName,
        customerId: adAccounts.customerId,
      })
      .from(campaigns)
      .innerJoin(adAccounts, eq(campaigns.adAccountId, adAccounts.id))
      .where(
        and(
          eq(campaigns.userId, userId),
          eq(campaigns.status, "paused"),
          isNotNull(campaigns.pausedForFundsAt),
          // Never switch back on an ad AdVault took down (lib/compliance).
          ne(campaigns.complianceStatus, "taken_down"),
          eq(adAccounts.billingMode, "platform"),
          isNotNull(campaigns.googleCampaignResourceName),
          isNotNull(adAccounts.customerId),
        ),
      )
      // Deterministic: the longest-waiting ad restarts first.
      .orderBy(campaigns.pausedForFundsAt, campaigns.id);
    // Our own ads restart only with an approved fixed total (lib/spendApproval).
    const rows: typeof found = [];
    for (const r of found) if (await mayRestart(r.id)) rows.push(r);
    if (rows.length === 0) return 0;

    // The plan must cover now (lib/planBilling). A plan that stopped and
    // whose period ran out is restarted by the API top-up path (off-session)
    // before this runs; without that the customer resumes from the campaign
    // page, which takes them through the plan checkout.
    if (!(await planAllowsRunningFor(userId))) {
      log("not resuming: no plan covers now", { userId });
      return 0;
    }

    const balance = (await getBalance(userId))?.balanceMinor ?? 0;
    const live = await liveWalletDailyMinor(userId);
    const pick = campaignsToResume({
      balanceMinor: balance,
      liveDailyMinor: live.dailyMinor,
      candidates: rows,
      fundedDays: MIN_FUNDED_DAYS,
      todayIso: new Date().toISOString().slice(0, 10),
    });
    if (pick.length === 0) return 0;

    const accessToken = await mccAccessToken();
    let resumed = 0;
    for (const c of pick) {
      try {
        await enableCampaign({ accessToken, customerId: c.customerId!, campaignResourceName: c.resourceName! });
        await db
          .update(campaigns)
          .set({ status: "live", pausedForFundsAt: null, lowBalanceAlertedAt: null, updatedAt: new Date() })
          .where(eq(campaigns.id, c.id));
        resumed += 1;
        log("resumed a campaign after a top-up", { campaignId: c.id });
      } catch (err) {
        log("could not resume a campaign", { campaignId: c.id, error: String(err) });
      }
    }
    return resumed;
  } catch (err) {
    log("resume threw", { userId, error: String(err) });
    return 0;
  }
}

/** Every user with a paused-for-funds platform campaign (spend sync backstop). */
export async function resumeAllFundedCampaigns(): Promise<number> {
  const users = await db
    .selectDistinct({ userId: campaigns.userId })
    .from(campaigns)
    .where(and(eq(campaigns.status, "paused"), isNotNull(campaigns.pausedForFundsAt)));
  let n = 0;
  for (const u of users) n += await resumeFundedCampaigns(u.userId);
  return n;
}
