import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { testEmailDomainSql } from "../lib/testMode/testEmailDomain.js";
import { db } from "../db/index.js";
import { requireAdminOrAnalyticsToken } from "../auth/adminAccess.js";
import { resolveRange } from "../lib/funnel/policy.js";

// Meta (Facebook + Instagram) ads performance for the org admin site's
// "Traffic & stats" view (2026-12-15). Read-only, DB only: reads the hourly-synced
// meta_ad_daily_metrics (0055) plus campaign name/status. Totals only, no PII.
// Same auth as /admin/ad-funnel and /admin/funnel: admin session or
// ADMIN_ANALYTICS_TOKEN bearer.

type CampaignRow = {
  id: string;
  business_name: string | null;
  label: string | null;
  meta_status: string | null;
  meta_effective_status: string | null;
  impressions: string | number | null;
  reach: string | number | null;
  link_clicks: string | number | null;
  spend_micros: string | number | null;
  signups: number;
};
type DayRow = {
  day: string;
  impressions: string | number | null;
  reach: string | number | null;
  link_clicks: string | number | null;
  spend_micros: string | number | null;
};

const n = (v: unknown) => Number(v ?? 0);
const ratio = (num: number, den: number) => (den > 0 ? num / den : null);

export async function adminMetaAdsRoutes(app: FastifyInstance) {
  app.get("/admin/meta-ads-summary", { onRequest: requireAdminOrAnalyticsToken }, async (req, reply) => {
    const q = req.query as { from?: string; to?: string };
    const range = resolveRange(q.from, q.to);
    if (!range) return reply.code(400).send({ error: "invalid_range" });
    const { from, to } = range;

    const camps = (
      await db.execute<CampaignRow>(sql`
        select c.id, c.business_name, u.internal_label as label, c.meta_status, c.meta_effective_status,
          sum(m.impressions) as impressions, sum(m.reach) as reach, sum(m.link_clicks) as link_clicks,
          sum(m.spend_micros) as spend_micros,
          (select count(*) from users s where s.signup_campaign_id = c.id and s.role = 'advertiser' and s.deleted_at is null
             and s.test_owner_id is null and not s.is_internal and not s.marked_test and not ${testEmailDomainSql("s.email")}
             and s.created_at >= ${from}::date and s.created_at < (${to}::date + 1))::int as signups
        from meta_ad_daily_metrics m
        join campaigns c on c.id = m.campaign_id
        join users u on u.id = c.user_id
        where m.date >= ${from}::date and m.date <= ${to}::date
        group by c.id, c.business_name, u.internal_label, c.meta_status, c.meta_effective_status
        order by sum(m.spend_micros) desc
      `)
    ).rows;
    const days = (
      await db.execute<DayRow>(sql`
        select m.date::text as day, sum(m.impressions) as impressions, sum(m.reach) as reach,
          sum(m.link_clicks) as link_clicks, sum(m.spend_micros) as spend_micros
        from meta_ad_daily_metrics m
        where m.date >= ${from}::date and m.date <= ${to}::date
        group by m.date order by m.date
      `)
    ).rows;

    const campaigns = camps.map((r) => {
      const spend = n(r.spend_micros) / 1e6;
      const linkClicks = n(r.link_clicks);
      return {
        campaignId: r.id,
        businessName: r.business_name,
        label: r.label,
        metaStatus: r.meta_status,
        effectiveStatus: r.meta_effective_status,
        impressions: n(r.impressions),
        reach: n(r.reach), // summed per day: a person seen on two days counts twice
        linkClicks,
        spend,
        costPerLinkClick: ratio(spend, linkClicks),
        signups: r.signups,
        costPerSignup: ratio(spend, r.signups),
      };
    });
    const byDay = days.map((d) => ({
      day: d.day,
      impressions: n(d.impressions),
      reach: n(d.reach),
      linkClicks: n(d.link_clicks),
      spend: n(d.spend_micros) / 1e6,
    }));
    const sum = (f: (c: (typeof campaigns)[number]) => number) => campaigns.reduce((t, c) => t + f(c), 0);
    const spend = sum((c) => c.spend);
    const linkClicks = sum((c) => c.linkClicks);
    return {
      generatedAt: new Date().toISOString(),
      from,
      to,
      currency: "USD",
      campaigns,
      byDay,
      totals: {
        impressions: sum((c) => c.impressions),
        reach: sum((c) => c.reach),
        linkClicks,
        spend,
        costPerLinkClick: ratio(spend, linkClicks),
        signups: sum((c) => c.signups),
      },
    };
  });
}
