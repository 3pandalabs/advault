import { pauseMeta } from "../lib/metaAds/launchMeta.js";
import { fetchInsights } from "../lib/metaAds/metrics.js";
import { isMetaAdsEnabled, metaAdsMode, metaBaseConfig, metaSpendDebitMode, metaWalletEnforceMode } from "../lib/metaAds/env.js";
import { syncMetaSpend } from "../lib/metaAds/spendSync.js";
import { enforceWallet, usersWithLiveMeta } from "../lib/wallet/enforce.js";
import { adAccounts, campaigns } from "../db/schema.js";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { notifyOps } from "../lib/ops/notify.js";
import { pauseCampaign, mccAccessToken, isMccConfigured } from "../lib/googleAds/mcc.js";

// Hourly: Meta spend of CUSTOMER campaigns into the shared wallet, then the
// cross-platform wallet check. BOTH steps default to log-only (META_SPEND_DEBIT,
// META_WALLET_ENFORCE): they log what they would do and change nothing. A no-op
// while META_ADS_MODE is off or Meta is unconfigured.
const SYNC_INTERVAL_MS = Number(process.env.META_SPEND_SYNC_INTERVAL_MS ?? 60 * 60 * 1000);

function log(msg: string, extra?: unknown): void {
  console.log(JSON.stringify({ job: "meta-spend-sync", msg, extra: extra ?? undefined }));
}

export async function runMetaSpendSync() {
  const base = metaBaseConfig();
  // Allowlist mode only: with META_ADS_MODE off/admin/internal nothing here runs.
  if (metaAdsMode() !== "allowlist" || !isMetaAdsEnabled() || !base) return null;
  const spend = await syncMetaSpend({
    mode: metaSpendDebitMode(),
    fetchDaily: (id, days) => fetchInsights(base, id, days),
    log,
  });
  const enforceMode = metaWalletEnforceMode();
  let wouldPause = 0;
  let paused = 0;
  for (const userId of await usersWithLiveMeta()) {
    try {
      const r = await enforceWallet({
        userId,
        mode: enforceMode,
        log,
        pause: async (entry) => {
          const [c] = await db.select().from(campaigns).where(eq(campaigns.id, entry.campaignId));
          if (!c) return;
          if (entry.platform === "meta") {
            await pauseMeta(c);
            await db.update(campaigns).set({ metaPausedForFundsAt: new Date() }).where(eq(campaigns.id, c.id));
          } else {
            if (!isMccConfigured() || !c.googleCampaignResourceName) return;
            const [acct] = await db.select().from(adAccounts).where(eq(adAccounts.id, c.adAccountId!));
            if (!acct?.customerId) return;
            await pauseCampaign({ accessToken: await mccAccessToken(), customerId: acct.customerId, campaignResourceName: c.googleCampaignResourceName });
            await db.update(campaigns).set({ status: "paused", pausedForFundsAt: new Date(), updatedAt: new Date() }).where(eq(campaigns.id, c.id));
          }
        },
      });
      wouldPause += r.wouldPause.length;
      paused += r.paused.length;
      if (r.failed.length > 0) {
        await notifyOps({
          title: "AdVault: could not pause an out-of-funds ad",
          message: `${r.failed.length} campaign(s) failed to pause across platforms; retried next run. There is no card-freeze backstop on Meta.`,
          priority: 4,
          tags: ["rotating_light"],
        }).catch(() => undefined);
      }
    } catch (err) {
      log("wallet check failed", { userId, error: String(err) });
    }
  }
  return { spend, enforceMode, wouldPause, paused };
}

export function startMetaSpendSync(): void {
  const tick = () =>
    runMetaSpendSync()
      .then((r) => {
        if (r && (r.spend.campaigns || r.wouldPause || r.paused)) log("sync complete", r);
      })
      .catch((err) => log("sync threw", err instanceof Error ? err.message : "error"));
  void tick();
  setInterval(tick, SYNC_INTERVAL_MS).unref();
}
