import { and, asc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { campaigns, metaAdDailyMetrics } from "../../db/schema.js";
import { metaGet } from "./client.js";
import { parseInsights, type InsightsRow, type MetaDailyRow } from "./insights.js";
import { envAdAccountId, isMetaAdsEnabled, metaBaseConfig, type MetaAdsConfig } from "./env.js";
import { reviewReasonFrom } from "./status.js";

// Meta performance for DISPLAY on admin / campaign views only. Spend here is
// 3PandaLabs' own (internal products): nothing in this file debits a wallet.

export async function upsertMetaDaily(campaignId: string, rows: MetaDailyRow[]): Promise<void> {
  if (rows.length === 0) return;
  const now = new Date();
  await db
    .insert(metaAdDailyMetrics)
    .values(rows.map((r) => ({ campaignId, ...r, updatedAt: now })))
    .onConflictDoUpdate({
      target: [metaAdDailyMetrics.campaignId, metaAdDailyMetrics.date],
      set: {
        impressions: sql`excluded.impressions`,
        reach: sql`excluded.reach`,
        linkClicks: sql`excluded.link_clicks`,
        spendMicros: sql`excluded.spend_micros`,
        updatedAt: now,
      },
    });
}

export async function fetchInsights(cfg: MetaAdsConfig, metaCampaignId: string, days: number): Promise<MetaDailyRow[]> {
  const until = new Date();
  const since = new Date(until.getTime() - days * 86_400_000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const res = await metaGet(cfg, `${metaCampaignId}/insights`, {
    fields: "impressions,reach,inline_link_clicks,spend",
    time_increment: "1",
    time_range: JSON.stringify({ since: fmt(since), until: fmt(until) }),
    limit: "100",
  });
  return parseInsights(Array.isArray(res.data) ? (res.data as InsightsRow[]) : []);
}

type AdStatusRow = { id?: string; effective_status?: string; ad_review_feedback?: unknown; issues_info?: unknown };

/** Meta's verdict on up to 50 ads of ONE account in one call (rate sense: per account, not per ad). */
export async function fetchAdStatuses(cfg: MetaAdsConfig, adIds: string[]): Promise<AdStatusRow[]> {
  const res = await metaGet(cfg, `act_${cfg.adAccountId}/ads`, {
    fields: "id,effective_status,ad_review_feedback,issues_info",
    filtering: JSON.stringify([{ field: "id", operator: "IN", value: adIds }]),
    limit: "50",
  });
  return Array.isArray(res.data) ? (res.data as AdStatusRow[]) : [];
}

const STATUS_BATCH = 50;

/**
 * One pass over every drafted Meta campaign: Insights per campaign (read-only)
 * and, batched per ad account, each ad's effective_status and review feedback.
 */
export async function runMetaMetricsSync(days = 7): Promise<{ campaigns: number; rows: number; statuses: number }> {
  const base = metaBaseConfig();
  if (!isMetaAdsEnabled() || !base) return { campaigns: 0, rows: 0, statuses: 0 };
  const list = await db
    .select({ id: campaigns.id, metaCampaignId: campaigns.metaCampaignId, metaAdId: campaigns.metaAdId, metaAdAccountId: campaigns.metaAdAccountId })
    .from(campaigns)
    .where(and(isNotNull(campaigns.metaCampaignId), inArray(campaigns.metaStatus, ["paused", "live"])));
  let rows = 0;
  for (const c of list) {
    try {
      const data = await fetchInsights(base, c.metaCampaignId!, days);
      await upsertMetaDaily(c.id, data);
      rows += data.length;
    } catch (e) {
      console.log(JSON.stringify({ job: "meta-metrics-sync", msg: "campaign failed", campaignId: c.id, error: e instanceof Error ? e.message : "error" }));
    }
  }

  // Ad status, one batch per account.
  const byAccount = new Map<string, { id: string; adId: string }[]>();
  const env = envAdAccountId();
  for (const c of list) {
    const acct = c.metaAdAccountId ?? env;
    if (!acct || !c.metaAdId) continue;
    byAccount.set(acct, [...(byAccount.get(acct) ?? []), { id: c.id, adId: c.metaAdId }]);
  }
  let statuses = 0;
  for (const [acct, items] of byAccount) {
    for (let i = 0; i < items.length; i += STATUS_BATCH) {
      const chunk = items.slice(i, i + STATUS_BATCH);
      try {
        const got = await fetchAdStatuses({ ...base, adAccountId: acct }, chunk.map((x) => x.adId));
        const byAd = new Map(got.map((g) => [g.id, g]));
        for (const item of chunk) {
          const g = byAd.get(item.adId);
          if (!g) continue;
          await db
            .update(campaigns)
            .set({
              metaEffectiveStatus: typeof g.effective_status === "string" ? g.effective_status : null,
              metaReviewFeedback: reviewReasonFrom(g.ad_review_feedback, g.issues_info),
              metaStatusCheckedAt: new Date(),
            })
            .where(eq(campaigns.id, item.id));
          statuses += 1;
        }
      } catch (e) {
        console.log(JSON.stringify({ job: "meta-metrics-sync", msg: "status batch failed", account: acct, error: e instanceof Error ? e.message : "error" }));
      }
    }
  }
  return { campaigns: list.length, rows, statuses };
}

export async function metaCampaignMetrics(campaignId: string, sinceDate: string) {
  const rows = await db
    .select()
    .from(metaAdDailyMetrics)
    .where(and(eq(metaAdDailyMetrics.campaignId, campaignId), gte(metaAdDailyMetrics.date, sinceDate)))
    .orderBy(asc(metaAdDailyMetrics.date));
  const totals = rows.reduce(
    (t, r) => ({
      impressions: t.impressions + r.impressions,
      reach: t.reach + r.reach,
      linkClicks: t.linkClicks + r.linkClicks,
      spendMicros: t.spendMicros + r.spendMicros,
    }),
    { impressions: 0, reach: 0, linkClicks: 0, spendMicros: 0 },
  );
  return {
    totals,
    days: rows.map((r) => ({
      date: r.date,
      impressions: r.impressions,
      reach: r.reach,
      linkClicks: r.linkClicks,
      spendMicros: r.spendMicros,
    })),
  };
}
