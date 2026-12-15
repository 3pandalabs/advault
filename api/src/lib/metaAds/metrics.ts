import { and, asc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { campaigns, metaAdDailyMetrics } from "../../db/schema.js";
import { metaGet } from "./client.js";
import { parseInsights, type InsightsRow, type MetaDailyRow } from "./insights.js";
import { metaAdsConfig, isMetaAdsEnabled, type MetaAdsConfig } from "./env.js";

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

/** One pass over every drafted Meta campaign. Read-only at Meta. */
export async function runMetaMetricsSync(days = 7): Promise<{ campaigns: number; rows: number }> {
  const cfg = metaAdsConfig();
  if (!isMetaAdsEnabled() || !cfg) return { campaigns: 0, rows: 0 };
  const list = await db
    .select({ id: campaigns.id, metaCampaignId: campaigns.metaCampaignId })
    .from(campaigns)
    .where(and(isNotNull(campaigns.metaCampaignId), inArray(campaigns.metaStatus, ["paused", "live"])));
  let rows = 0;
  for (const c of list) {
    try {
      const data = await fetchInsights(cfg, c.metaCampaignId!, days);
      await upsertMetaDaily(c.id, data);
      rows += data.length;
    } catch (e) {
      console.log(JSON.stringify({ job: "meta-metrics-sync", msg: "campaign failed", campaignId: c.id, error: e instanceof Error ? e.message : "error" }));
    }
  }
  return { campaigns: list.length, rows };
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
