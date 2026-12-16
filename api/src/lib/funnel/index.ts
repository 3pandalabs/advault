import { sql } from "drizzle-orm";
import { testEmailDomainSql } from "../testMode/testEmailDomain.js";
import { db } from "../../db/index.js";
import { MAX_ROWS_PER_DAY, MAX_VISITS_PER_ROW_DAY, hasUtm, mergeFunnel, normaliseUtm, type FunnelRow, type Utm } from "./policy.js";

// Funnel metrics by traffic source, I/O half (2026-12-15, migration 0057).

/** Counts one landing. false = ignored (no utm source/campaign, or a cap reached). */
export async function recordUtmLanding(raw: unknown, now = new Date()): Promise<boolean> {
  const u: Utm = normaliseUtm(raw);
  if (!hasUtm(u)) return false;
  const day = now.toISOString().slice(0, 10);

  const existing = await db.execute<{ visits: number }>(
    sql`select visits from utm_site_visits where day = ${day} and utm_source = ${u.source} and utm_medium = ${u.medium} and utm_campaign = ${u.campaign}`,
  );
  const cur = existing.rows[0];
  if (cur) {
    if (Number(cur.visits) >= MAX_VISITS_PER_ROW_DAY) return false;
  } else {
    const n = await db.execute<{ n: number }>(sql`select count(*)::int as n from utm_site_visits where day = ${day}`);
    if (Number(n.rows[0]?.n ?? 0) >= MAX_ROWS_PER_DAY) return false;
  }
  await db.execute(sql`
    insert into utm_site_visits (day, utm_source, utm_medium, utm_campaign, visits)
    values (${day}, ${u.source}, ${u.medium}, ${u.campaign}, 1)
    on conflict (day, utm_source, utm_medium, utm_campaign) do update set visits = utm_site_visits.visits + 1`);
  return true;
}

/**
 * Funnel per day and source/campaign over [from, to] (UTC days, inclusive).
 * Sign-up columns are a cohort: users created that day, and how many of THOSE
 * users have (ever, to date) made a campaign / a ready ad / a paid purchase or
 * invoice. Customers only: admins, internal (0032), marked-test (0046), admin
 * test customers (0030), deleted and SiteVault-origin accounts are left out.
 */
export async function funnelRows(from: string, to: string): Promise<FunnelRow[]> {
  const visits = (
    await db.execute<{ day: string; source: string; campaign: string; visits: number }>(sql`
      select day::text as day, utm_source as source, utm_campaign as campaign, sum(visits)::int as visits
      from utm_site_visits where day >= ${from} and day <= ${to}
      group by day, utm_source, utm_campaign`)
  ).rows;

  const signups = (
    await db.execute<{
      day: string; source: string; campaign: string; signups: number;
      first_campaign: number; first_ad: number; first_payment: number;
    }>(sql`
      select (u.created_at at time zone 'UTC')::date::text as day,
        coalesce(u.signup_utm_source, '') as source,
        coalesce(u.signup_utm_campaign, '') as campaign,
        count(*)::int as signups,
        (count(*) filter (where exists (select 1 from campaigns c where c.user_id = u.id)))::int as first_campaign,
        (count(*) filter (where exists (select 1 from creatives cr join campaigns c on c.id = cr.campaign_id
            where c.user_id = u.id and cr.render_status = 'ready')))::int as first_ad,
        (count(*) filter (where exists (select 1 from purchases p where p.user_id = u.id
              and p.status in ('paid','producing','delivered') and p.amount_minor > 0)
            or exists (select 1 from subscription_invoices i where i.user_id = u.id and i.status = 'paid')))::int as first_payment
      from users u
      where u.role = 'advertiser' and u.signup_app = 'advault' and u.test_owner_id is null
        and not u.is_internal and not u.marked_test and not ${testEmailDomainSql("u.email")} and u.deleted_at is null
        and (u.created_at at time zone 'UTC')::date >= ${from}::date
        and (u.created_at at time zone 'UTC')::date <= ${to}::date
      group by 1, 2, 3`)
  ).rows;

  return mergeFunnel(
    visits.map((v) => ({ day: v.day, source: v.source, campaign: v.campaign, visits: Number(v.visits) })),
    signups.map((s) => ({
      day: s.day, source: s.source, campaign: s.campaign, signups: Number(s.signups),
      firstCampaign: Number(s.first_campaign), firstAd: Number(s.first_ad), firstPayment: Number(s.first_payment),
    })),
  );
}
