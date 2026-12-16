import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { testEmailDomainSql } from "../lib/testMode/testEmailDomain.js";
import { z } from "zod";
import { db } from "../db/index.js";
import { requireAdminOrAnalyticsToken } from "../auth/adminAccess.js";
import { SEGMENTS, segmentOf, type Segment } from "../lib/insights/policy.js";
import { formatMinor, type Currency } from "../lib/pricing/index.js";
import { WINDOW_DAYS, assess, dailyBurn } from "../lib/vendors/balancePolicy.js";
import { microsToMinor } from "../lib/adMetrics/policy.js";
import { servingState } from "../lib/adsConversion/policy.js";

// The admin Business page (web /dashboard/admin/business): customers, the
// signup -> launch funnel, customer groups, categories, revenue and top ads.
// Read-only and DB-only. Customers = advertisers that are not deleted; admins,
// test customers (0030), accounts marked as test (0046) and 3PandaLabs' own
// internal accounts (0032) are left out so our own testing and our own ads
// don't count as customers or revenue. Internal accounts (not marked test) are
// listed on their own under `internal`.

type CustomerRow = {
  id: string;
  email: string;
  business_name: string | null;
  business_category: string | null;
  created_at: Date;
  photos: number;
  campaigns: number;
  ads_made: number;
  paid_ads: number;
  launched: number;
  live_now: number;
  active_months_90d: number;
  last_activity_at: Date | null;
  views: number;
  revenue_minor: number;
  currency_code: string;
};

// Revenue rows: paid ads/add-ons (purchases past "paid", amount > 0) and paid
// subscription invoices.
const PAID_PURCHASE = sql`p.status in ('paid','producing','delivered') and p.amount_minor > 0`;

export async function adminInsightsRoutes(app: FastifyInstance) {
  app.get("/admin/business", { onRequest: requireAdminOrAnalyticsToken }, async () => {
    const now = new Date();

    const customers = (
      await db.execute<CustomerRow>(sql`
        select
          u.id, u.email, u.business_name, u.business_category, u.created_at, u.currency_code,
          (select count(*)::int from assets a where a.user_id = u.id and a.kind = 'photo') as photos,
          (select count(*)::int from campaigns c where c.user_id = u.id) as campaigns,
          (select count(*)::int from creatives cr join campaigns c on c.id = cr.campaign_id
             where c.user_id = u.id and cr.render_status = 'ready') as ads_made,
          (select count(*)::int from purchases p where p.user_id = u.id and p.sku = 'new_ad' and ${PAID_PURCHASE}) as paid_ads,
          (select count(*)::int from campaigns c where c.user_id = u.id and c.launched_at is not null) as launched,
          (select count(*)::int from campaigns c where c.user_id = u.id and c.status = 'live') as live_now,
          (select count(distinct m)::int from (
              select date_trunc('month', p.created_at) m from purchases p
                where p.user_id = u.id and ${PAID_PURCHASE} and p.created_at > now() - interval '90 days'
              union select date_trunc('month', i.paid_at) from subscription_invoices i
                where i.user_id = u.id and i.status = 'paid' and i.paid_at > now() - interval '90 days'
              union select date_trunc('month', c.launched_at) from campaigns c
                where c.user_id = u.id and c.launched_at > now() - interval '90 days'
            ) months) as active_months_90d,
          greatest(
            (select max(a.created_at) from assets a where a.user_id = u.id),
            (select max(c.updated_at) from campaigns c where c.user_id = u.id),
            (select max(p.created_at) from purchases p where p.user_id = u.id)
          ) as last_activity_at,
          coalesce((select sum(m.views)::bigint from campaign_daily_metrics m join campaigns c on c.id = m.campaign_id
             where c.user_id = u.id), 0)::int as views,
          coalesce((select sum(p.amount_minor) from purchases p where p.user_id = u.id and ${PAID_PURCHASE}), 0)::int
            + coalesce((select sum(i.amount_minor) from subscription_invoices i where i.user_id = u.id and i.status = 'paid'), 0)::int
            as revenue_minor
        from users u
        where u.role = 'advertiser' and u.test_owner_id is null and not u.is_internal and not u.marked_test and not ${testEmailDomainSql("u.email")} and u.deleted_at is null
        order by u.created_at desc
      `)
    ).rows;

    const list = customers.map((c) => {
      const segment = segmentOf(
        {
          createdAt: new Date(c.created_at),
          photos: c.photos,
          campaigns: c.campaigns,
          adsMade: c.ads_made,
          paidAds: c.paid_ads,
          launched: c.launched,
          liveNow: c.live_now,
          activeMonths90d: c.active_months_90d,
          lastActivityAt: c.last_activity_at ? new Date(c.last_activity_at) : null,
        },
        now,
      );
      return {
        id: c.id,
        email: c.email,
        businessName: c.business_name,
        category: c.business_category,
        createdAt: c.created_at,
        segment,
        photos: c.photos,
        campaigns: c.campaigns,
        adsMade: c.ads_made,
        paidAds: c.paid_ads,
        launched: c.launched,
        liveNow: c.live_now,
        views: Number(c.views),
        revenueDisplay: formatMinor(c.revenue_minor, c.currency_code as Currency),
        lastActivityAt: c.last_activity_at,
      };
    });

    const day = 86_400_000;
    const since = (d: number) => list.filter((c) => now.getTime() - new Date(c.createdAt).getTime() <= d * day).length;
    const segments = (Object.keys(SEGMENTS) as Segment[]).map((key) => ({
      key,
      ...SEGMENTS[key],
      count: list.filter((c) => c.segment === key).length,
    }));

    const funnel = [
      { step: "Signed up", count: list.length },
      { step: "Uploaded photos", count: list.filter((c) => c.photos > 0).length },
      { step: "Paid for an ad", count: list.filter((c) => c.paidAds > 0).length },
      { step: "Ad made", count: list.filter((c) => c.adsMade > 0).length },
      { step: "Launched", count: list.filter((c) => c.launched > 0).length },
      { step: "Live now", count: list.filter((c) => c.liveNow > 0).length },
    ];

    const categories = (
      await db.execute<{
        category: string;
        customers: number;
        campaigns: number;
        ads_made: number;
        launched: number;
        views: number;
      }>(sql`
        select c.business_category as category,
          count(distinct c.user_id)::int as customers,
          count(*)::int as campaigns,
          coalesce(sum((select count(*) from creatives cr where cr.campaign_id = c.id and cr.render_status = 'ready')), 0)::int as ads_made,
          count(c.launched_at)::int as launched,
          coalesce(sum((select sum(m.views) from campaign_daily_metrics m where m.campaign_id = c.id)), 0)::bigint as views
        from campaigns c join users u on u.id = c.user_id
        where u.role = 'advertiser' and u.test_owner_id is null and not u.is_internal and not u.marked_test and not ${testEmailDomainSql("u.email")} and u.deleted_at is null
        group by c.business_category
        order by customers desc, campaigns desc
      `)
    ).rows.map((r) => ({ ...r, views: Number(r.views) }));

    const revenue = (
      await db.execute<{ source: string; currency_code: string; last30: number; all_time: number; count: number }>(sql`
        select source, currency_code, sum(last30)::int as last30, sum(amount)::int as all_time, count(*)::int as count from (
          select case p.sku when 'new_ad' then 'Ads ($10 each)' when 'cinematic' then 'Cinematic' when 'offer_change' then 'Offer changes ($2)' else p.sku end as source,
            p.currency_code, p.amount_minor as amount,
            case when p.created_at > now() - interval '30 days' then p.amount_minor else 0 end as last30
          from purchases p join users u on u.id = p.user_id
          where ${PAID_PURCHASE} and u.role = 'advertiser' and u.test_owner_id is null and not u.is_internal and not u.marked_test and not ${testEmailDomainSql("u.email")}
          union all
          select 'Subscriptions', i.currency_code, i.amount_minor,
            case when i.paid_at > now() - interval '30 days' then i.amount_minor else 0 end
          from subscription_invoices i join users u on u.id = i.user_id
          where i.status = 'paid' and u.role = 'advertiser' and u.test_owner_id is null and not u.is_internal and not u.marked_test and not ${testEmailDomainSql("u.email")}
        ) r group by source, currency_code order by all_time desc
      `)
    ).rows.map((r) => ({
      source: r.source,
      currency: r.currency_code,
      count: r.count,
      last30Display: formatMinor(r.last30, r.currency_code as Currency),
      allTimeDisplay: formatMinor(r.all_time, r.currency_code as Currency),
    }));

    const topAds = (
      await db.execute<{
        campaign_id: string;
        business_name: string;
        category: string;
        email: string;
        status: string;
        views: number;
        impressions: number;
        clicks: number;
        cost_micros: number;
      }>(sql`
        select c.id as campaign_id, c.business_name, c.business_category as category, u.email, c.status,
          sum(m.views)::bigint as views, sum(m.impressions)::bigint as impressions,
          sum(m.clicks)::bigint as clicks, sum(m.cost_micros)::bigint as cost_micros
        from campaign_daily_metrics m join campaigns c on c.id = m.campaign_id join users u on u.id = c.user_id
        group by c.id, u.email
        having sum(m.views) > 0
        order by sum(m.views) desc
        limit 10
      `)
    ).rows.map((r) => {
      const views = Number(r.views);
      const impressions = Number(r.impressions);
      return {
        campaignId: r.campaign_id,
        businessName: r.business_name,
        category: r.category,
        email: r.email,
        status: r.status,
        views,
        clicks: Number(r.clicks),
        viewRate: impressions > 0 ? views / impressions : null,
        costPerView: views > 0 ? Number(r.cost_micros) / 1e6 / views : null,
      };
    });

    // 3PandaLabs' own accounts (0032): real full-price charges, but the org
    // paying itself, so shown apart from customers and revenue.
    const internal = (
      await db.execute<{ id: string; email: string; label: string | null; currency_code: string; paid_minor: number; last30_minor: number }>(sql`
        select u.id, u.email, u.internal_label as label, u.currency_code,
          (coalesce((select sum(p.amount_minor) from purchases p where p.user_id = u.id and ${PAID_PURCHASE}), 0)
            + coalesce((select sum(i.amount_minor) from subscription_invoices i where i.user_id = u.id and i.status = 'paid'), 0))::int as paid_minor,
          (coalesce((select sum(p.amount_minor) from purchases p where p.user_id = u.id and ${PAID_PURCHASE} and p.created_at > now() - interval '30 days'), 0)
            + coalesce((select sum(i.amount_minor) from subscription_invoices i where i.user_id = u.id and i.status = 'paid' and i.paid_at > now() - interval '30 days'), 0))::int as last30_minor
        from users u
        where u.is_internal and not u.marked_test and not ${testEmailDomainSql("u.email")} and u.deleted_at is null
        order by u.internal_label nulls last, u.email
      `)
    ).rows.map((r) => ({
      id: r.id,
      email: r.email,
      label: r.label,
      paidMinor: r.paid_minor,
      paidDisplay: formatMinor(r.paid_minor, r.currency_code as Currency),
      last30Display: formatMinor(r.last30_minor, r.currency_code as Currency),
    }));

    // fal credit (render/falBalanceWatch.ts readings): balance, spend rate,
    // the dynamic alert line and days left. Null until the first reading.
    const falRows = (
      await db.execute<{ balance_micros: number; taken_at: Date }>(sql`
        select balance_micros, taken_at from vendor_balance_snapshots
        where vendor = 'fal' and taken_at > now() - make_interval(days => ${WINDOW_DAYS})
        order by taken_at desc
      `)
    ).rows;
    const fal = falRows.length
      ? {
          balance: Number(falRows[0].balance_micros) / 1e6,
          checkedAt: falRows[0].taken_at,
          ...assess(
            Number(falRows[0].balance_micros) / 1e6,
            dailyBurn(falRows.map((r) => ({ balance: Number(r.balance_micros) / 1e6, at: new Date(r.taken_at) })), now),
          ),
        }
      : null;

    return {
      generatedAt: now.toISOString(),
      fal,
      totals: {
        customers: list.length,
        signups7d: since(7),
        signups30d: since(30),
        liveNow: funnel[5].count,
        adsMade: list.reduce((s, c) => s + c.adsMade, 0),
        totalViews: list.reduce((s, c) => s + c.views, 0),
      },
      funnel,
      segments,
      categories,
      revenue,
      topAds,
      customers: list,
      internal,
    };
  });

  // Ad funnel for 3PandaLabs' own ads (2026-12-05, org admin "Ads" tab): per
  // internal-account campaign, Google clicks and spend (hourly synced
  // campaign_daily_metrics), ad visits (0045), real sign-ups that came from it,
  // what happened to their Google conversion report (0054), and whether the ad
  // is still getting clicks. Read-only, DB only. `days` = report window.
  app.get("/admin/ad-funnel", { onRequest: requireAdminOrAnalyticsToken }, async (req) => {
    const days = Math.min(Math.max(Number((req.query as { days?: string }).days) || 30, 1), 365);
    const today = new Date().toISOString().slice(0, 10);
    const rows = (
      await db.execute<{
        id: string;
        business_name: string | null;
        category: string | null;
        label: string | null;
        status: string;
        impressions: number | null;
        clicks: number | null;
        cost_micros: number | null;
        last_click: string | null;
        visits: number | null;
        signups: number;
        conv_sent: number;
        conv_rejected: number;
        conv_failed: number;
      }>(sql`
        select c.id, c.business_name, c.business_category as category, u.internal_label as label, c.status,
          (select sum(m.impressions) from campaign_daily_metrics m where m.campaign_id = c.id and m.date > current_date - ${days}::int) as impressions,
          (select sum(m.clicks) from campaign_daily_metrics m where m.campaign_id = c.id and m.date > current_date - ${days}::int) as clicks,
          (select sum(m.cost_micros) from campaign_daily_metrics m where m.campaign_id = c.id and m.date > current_date - ${days}::int) as cost_micros,
          (select max(m.date)::text from campaign_daily_metrics m where m.campaign_id = c.id and m.clicks > 0) as last_click,
          (select sum(v.visits) from campaign_site_visits v where v.campaign_id = c.id and v.day > current_date - ${days}::int) as visits,
          (select count(*) from users s where s.signup_campaign_id = c.id and s.role = 'advertiser' and s.deleted_at is null
             and s.test_owner_id is null and not s.is_internal and not s.marked_test and not ${testEmailDomainSql("s.email")})::int as signups,
          (select count(*) from users s where s.signup_campaign_id = c.id and s.signup_conversion_status = 'sent')::int as conv_sent,
          (select count(*) from users s where s.signup_campaign_id = c.id and s.signup_conversion_status = 'rejected')::int as conv_rejected,
          (select count(*) from users s where s.signup_campaign_id = c.id and s.signup_conversion_status = 'failed')::int as conv_failed
        from campaigns c join users u on u.id = c.user_id
        where u.is_internal and not u.marked_test and not ${testEmailDomainSql("u.email")} and u.deleted_at is null and c.google_campaign_resource_name is not null
        order by c.created_at desc
      `)
    ).rows;
    const campaigns = rows.map((r) => {
      const clicks = Number(r.clicks ?? 0);
      const costMicros = Number(r.cost_micros ?? 0);
      return {
        campaignId: r.id,
        businessName: r.business_name,
        category: r.category,
        label: r.label,
        status: r.status,
        impressions: Number(r.impressions ?? 0),
        clicks,
        spend: costMicros / 1e6,
        costPerClick: clicks > 0 ? costMicros / 1e6 / clicks : null,
        visits: Number(r.visits ?? 0),
        signups: r.signups,
        costPerSignup: r.signups > 0 ? costMicros / 1e6 / r.signups : null,
        lastClickDate: r.last_click,
        serving: servingState(r.status, r.last_click, today),
        conversions: { sent: r.conv_sent, rejected: r.conv_rejected, failed: r.conv_failed },
      };
    });
    const sum = (f: (c: (typeof campaigns)[number]) => number) => campaigns.reduce((t, c) => t + f(c), 0);
    return {
      generatedAt: new Date().toISOString(),
      days,
      currency: "USD",
      campaigns,
      totals: {
        clicks: sum((c) => c.clicks),
        spend: sum((c) => c.spend),
        visits: sum((c) => c.visits),
        signups: sum((c) => c.signups),
        conversions: {
          sent: sum((c) => c.conversions.sent),
          rejected: sum((c) => c.conversions.rejected),
          failed: sum((c) => c.conversions.failed),
        },
        stalled: campaigns.filter((c) => c.serving === "stalled").length,
      },
    };
  });

  // Account counts for the org admin site's AdVault section: who is a real
  // customer and who is us. Not-deleted accounts only, four disjoint groups,
  // first match wins:
  //   test      admin-made test customers (users.test_owner_id, 0030), per
  //             owning admin (owners are admins, so their emails are ours),
  //             PLUS accounts an admin marked as test (users.marked_test,
  //             0046: they keep their login; `markedByAdmin`). A marked
  //             account that is also internal counts here, not as internal.
  //             PLUS accounts on a test email domain (example.com/.org/.net
  //             and subdomains, *.invalid; lib/testMode/testEmailDomain,
  //             decided from the email at query time; `testEmailDomain`).
  //   internal  3PandaLabs' own accounts (users.is_internal, 0032) and the
  //             product labels they advertise (no customer data)
  //   real      every other advertiser, i.e. exactly the `customers` of
  //             /admin/business
  //   admins    role = 'admin' (never counted in the other three)
  // A test customer whose owner is gone still counts, with ownerEmail null.
  app.get("/admin/account-counts", { onRequest: requireAdminOrAnalyticsToken }, async () => {
    // ONE query classifies every not-deleted account (group + plain-English
    // reason); the counts and the member lists below both come from it, so
    // they cannot disagree.
    const accounts = (
      await db.execute<{
        email: string;
        name: string | null;
        created_at: Date | string;
        grp: "real" | "test" | "internal" | "admins";
        sub: "created" | "marked" | "domain" | null;
        label: string | null;
      }>(sql`
        select email, coalesce(nullif(business_name, ''), nullif(display_name, '')) as name, created_at,
          case
            when role = 'admin' then 'admins'
            when test_owner_id is not null or marked_test or ${testEmailDomainSql()} then 'test'
            when is_internal then 'internal'
            else 'real'
          end as grp,
          case when role = 'advertiser' and test_owner_id is not null then 'created'
               when role = 'advertiser' and marked_test then 'marked'
               when role = 'advertiser' then 'domain' end as sub,
          internal_label as label
        from users
        where deleted_at is null
        order by created_at desc, email
      `)
    ).rows;
    const members: Record<"real" | "test" | "internal" | "admins", { email: string; name?: string; createdAt: string; reason: string }[]> = {
      real: [],
      test: [],
      internal: [],
      admins: [],
    };
    let created = 0;
    let marked = 0;
    let domain = 0;
    for (const a of accounts) {
      // Admin rows are never counted as test, whatever their flags.
      if (a.grp === "test") {
        if (a.sub === "created") created++;
        else if (a.sub === "marked") marked++;
        else if (a.sub === "domain") domain++;
        else continue;
      }
      const reason =
        a.grp === "admins" ? "admin"
        : a.grp === "test" ? (a.sub === "created" ? "created by admin" : a.sub === "marked" ? "marked as test" : "test email domain")
        : a.grp === "internal" ? (a.label ? `internal product (${a.label})` : "internal product")
        : "customer";
      members[a.grp].push({
        email: a.email,
        ...(a.name ? { name: a.name } : {}),
        createdAt: new Date(a.created_at).toISOString(),
        reason,
      });
    }
    const totals = { real: members.real.length, created, marked, domain, internal: members.internal.length, admins: members.admins.length };
    const byOwner = (
      await db.execute<{ owner_email: string | null; count: number }>(sql`
        select o.email as owner_email, count(*)::int as count
        from users t left join users o on o.id = t.test_owner_id
        where t.role = 'advertiser' and t.test_owner_id is not null and t.deleted_at is null
        group by o.email
        order by count(*) desc, o.email
      `)
    ).rows.map((r) => ({ ownerEmail: r.owner_email, count: r.count }));
    const labels = (
      await db.execute<{ label: string | null; count: number }>(sql`
        select internal_label as label, count(*)::int as count
        from users
        where role = 'advertiser' and test_owner_id is null and not marked_test and not ${testEmailDomainSql()} and is_internal and deleted_at is null
        group by internal_label
        order by internal_label nulls last
      `)
    ).rows;
    return {
      generatedAt: new Date().toISOString(),
      real: totals.real,
      test: {
        total: totals.created + totals.marked + totals.domain,
        createdByAdmins: totals.created,
        markedByAdmin: totals.marked,
        testEmailDomain: totals.domain,
        byOwner,
      },
      internal: { total: totals.internal, labels },
      admins: totals.admins,
      // Who is in each group (same classification as the counts above). Emails
      // appear here: only the Access-protected admin page may show them.
      members,
    };
  });

  // 3PandaLabs' own accounts (0032) in a date range, for the org admin site's
  // "Internal" tab: what each internal account paid AdVault and what Google
  // actually spent on its campaigns. Aggregates only. `until` is exclusive.
  //   paid.adBudgetMinor  wallet top-ups (payments purpose topup), by paid time
  //   paid.adsMinor / websiteMinor / siteOfferMinor / videoBundleMinor
  //                       paid purchases by sku (paid_at)
  //   paid.planMinor      plan invoices paid with their own charge (an external
  //                       'subinv:<id>' top-up credit exists)
  //   paid.otherMinor     creation_fee payments
  //   planFromWalletMinor plan invoices drawn from the ad budget (platform
  //                       billing): no separate charge, already in adBudget
  //   adSpendMinor        Google-reported cost (campaign_daily_metrics, synced
  //                       hourly) on campaign days in the range, any billing mode
  app.get(
    "/admin/internal-spend",
    {
      onRequest: requireAdminOrAnalyticsToken,
      schema: {
        querystring: z.object({
          since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        }),
      },
    },
    async (req) => {
      const { since, until } = req.query as { since: string; until: string };
      const from = `${since}T00:00:00Z`;
      const to = `${until}T00:00:00Z`;
      const inRange = (col: ReturnType<typeof sql>) => sql`${col} >= ${from}::timestamptz and ${col} < ${to}::timestamptz`;
      const purchased = (skus: string[]) => sql`coalesce((select sum(p.amount_minor) from purchases p
          where p.user_id = u.id and ${PAID_PURCHASE} and p.sku in (${sql.join(skus.map((k) => sql`${k}`), sql`, `)})
          and ${inRange(sql`coalesce(p.paid_at, p.created_at)`)}), 0)::int`;
      const paidPayments = (purpose: string) => sql`coalesce((select sum(p.amount_minor) from payments p
          where p.user_id = u.id and p.status = 'paid' and p.purpose = ${purpose} and ${inRange(sql`p.updated_at`)}), 0)::int`;
      const invoices = (external: boolean) => sql`coalesce((select sum(i.amount_minor) from subscription_invoices i
          where i.user_id = u.id and i.status = 'paid' and ${inRange(sql`i.paid_at`)}
          and ${external ? sql`` : sql`not`} exists (select 1 from ledger_entries le
            where le.type = 'topup' and le.external_ref = 'subinv:' || i.id::text)), 0)::int`;

      const rows = (
        await db.execute<{
          email: string;
          label: string | null;
          currency_code: string;
          ad_budget: number;
          ads: number;
          website: number;
          site_offer: number;
          video_bundle: number;
          plan: number;
          plan_wallet: number;
          other: number;
          spend_micros: number | string;
          campaigns_with_spend: number;
          launched: number;
          ads_made: number;
        }>(sql`
          select u.email, u.internal_label as label, u.currency_code,
            ${paidPayments("topup")} as ad_budget,
            ${purchased(["new_ad", "offer_change"])} as ads,
            ${purchased(["website"])} as website,
            ${purchased(["site_offer"])} as site_offer,
            ${purchased(["cinematic", "cinematic_pack"])} as video_bundle,
            ${invoices(true)} as plan,
            ${invoices(false)} as plan_wallet,
            ${paidPayments("creation_fee")} as other,
            coalesce((select sum(m.cost_micros) from campaign_daily_metrics m join campaigns c on c.id = m.campaign_id
              where c.user_id = u.id and m.date >= ${since}::date and m.date < ${until}::date), 0)::bigint as spend_micros,
            (select count(distinct m.campaign_id)::int from campaign_daily_metrics m join campaigns c on c.id = m.campaign_id
              where c.user_id = u.id and m.cost_micros > 0 and m.date >= ${since}::date and m.date < ${until}::date) as campaigns_with_spend,
            (select count(*)::int from campaigns c where c.user_id = u.id and c.launched_at is not null) as launched,
            (select count(distinct (cr.campaign_id, date_trunc('minute', cr.created_at)))::int from creatives cr
              join campaigns c on c.id = cr.campaign_id
              where c.user_id = u.id and cr.kind <> 'upload' and ${inRange(sql`cr.created_at`)}) as ads_made
          from users u
          where u.is_internal
          order by u.internal_label nulls last, u.email
        `)
      ).rows;

      return {
        since,
        until,
        accounts: rows.map((r) => {
          const paid = {
            adBudgetMinor: r.ad_budget,
            adsMinor: r.ads,
            websiteMinor: r.website,
            siteOfferMinor: r.site_offer,
            videoBundleMinor: r.video_bundle,
            planMinor: r.plan,
            otherMinor: r.other,
          };
          const feesMinor = paid.adsMinor + paid.websiteMinor + paid.siteOfferMinor + paid.videoBundleMinor + paid.planMinor + paid.otherMinor;
          return {
            label: r.label,
            email: r.email,
            currency: r.currency_code,
            paid: { ...paid, feesMinor, totalMinor: paid.adBudgetMinor + feesMinor },
            planFromWalletMinor: r.plan_wallet,
            adSpendMinor: microsToMinor(Number(r.spend_micros)),
            campaignsWithSpend: r.campaigns_with_spend,
            launchedCampaigns: r.launched,
            adsMade: r.ads_made,
          };
        }),
      };
    },
  );
}
