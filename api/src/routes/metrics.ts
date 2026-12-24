import { sql } from "drizzle-orm";
import { testEmailDomainSql } from "../lib/testMode/testEmailDomain.js";
import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { env } from "../env.js";
import { secretEquals } from "../lib/crypto.js";
import { accountUsageCounts } from "../lib/sharedAccount/index.js";
import { ambassadorMetrics } from "../lib/ambassador/metrics.js";
import { cpuPercentOfOneCore, requestsLastHour } from "../metrics/collector.js";

// Ops-only endpoint, scraped by the admin page (admin.3pandalabs.com). The
// admin Worker calls this server-side and holds the token as a Worker secret,
// so it never reaches a browser.
//
// Deliberately outside the product API surface: no JWT, its own bearer token,
// and aggregate counts only — nothing here identifies an advertiser, names a
// business, or reports a spend figure tied to one account.
//
// The response envelope (app/collectedAt/uptimeSeconds/counts/traffic/process/
// database) is shared across every 3PandaLabs app so the admin page's rendering
// script stays generic. Change the `counts` keys freely — that is the per-app
// part — but not the shape around them.

type CountsRow = {
  advertisers: number;
  campaigns: number;
  live_campaigns: number;
  creatives: number;
  rendered_creatives: number;
  failed_creatives: number;
  queued_render_jobs: number;
  queued_youtube_uploads: number;
  failed_youtube_uploads: number;
  rendered_not_on_youtube: number;
  videos_pending_review: number;
  creatives_on_youtube: number;
  advertiser_youtube_channels: number;
  live_campaigns_without_ads: number;
  offer_changes_live: number;
  offer_changes_waiting_google: number;
  offer_changes_disapproved_30d: number;
  connected_ad_accounts: number;
  platform_funded_accounts: number;
  customer_funded_accounts: number;
  billing_link_incomplete: number;
  platform_awaiting_card: number;
  platform_awaiting_account: number;
  active_sessions: number;
  paying_subscribers: number;
  past_due_subscribers: number;
  plan_stopping_subscribers: number;
  plan_included_month_subscribers: number;
  mrr_minor_inr: number;
  mrr_minor_usd: number;
  wallet_balance_minor_inr: number;
  wallet_balance_minor_usd: number;
  offers_awaiting_reply: number;
  offers_approved_this_month: number;
  cinematic_awaiting_production: number;
  cinematic_delivered: number;
  cinematic_failed_unrefunded: number;
  add_on_revenue_minor_inr: number;
  add_on_revenue_minor_usd: number;
  internal_accounts: number;
  internal_mrr_minor_inr: number;
  internal_mrr_minor_usd: number;
  internal_add_on_revenue_minor_inr: number;
  internal_add_on_revenue_minor_usd: number;
  leads_total: number;
  leads_30d: number;
  leads_quote_30d: number;
  leads_callback_30d: number;
  leads_booking_30d: number;
  leads_from_ads_30d: number;
  leads_unmatched: number;
};

type DatabaseRow = {
  size_bytes: string;
  size_pretty: string;
  connections: number;
};

export async function metricsRoutes(app: FastifyInstance) {
  app.get("/metrics", async (req, reply) => {
    if (!env.METRICS_TOKEN) {
      // Unset rather than wrong: the container still boots without the env var
      // so a deploy can never be bricked by a missing ops secret.
      return reply.code(503).send({ error: "metrics_disabled" });
    }

    const header = req.headers.authorization ?? "";
    const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!secretEquals(presented, env.METRICS_TOKEN)) {
      return reply.code(401).send({ error: "unauthorized" });
    }

    const counts = await db.execute<CountsRow>(sql`
      select
        (select count(*) from users)::int as advertisers,
        (select count(*) from campaigns)::int as campaigns,
        (select count(*) from campaigns where status = 'live')::int as live_campaigns,
        (select count(*) from creatives)::int as creatives,
        (select count(*) from creatives where render_status = 'ready')::int as rendered_creatives,
        (select count(*) from creatives where render_status = 'failed')::int as failed_creatives,
        (select count(*) from render_jobs where status in ('queued','running'))::int as queued_render_jobs,
        -- The YouTube chain. A creative that rendered but never reached YouTube
        -- cannot be attached to a campaign, so these three are the difference
        -- between "ads are being produced" and "ads that can actually serve".
        -- rendered_not_on_youtube climbing while the render counts look
        -- healthy is the signature of the upload worker being down or having no
        -- channel credential, which is otherwise completely silent.
        (select count(*) from youtube_upload_jobs where status in ('queued','running'))::int as queued_youtube_uploads,
        (select count(*) from creatives where youtube_upload_status = 'failed')::int as failed_youtube_uploads,
        -- Unreviewed/rejected customer uploads are held back on purpose, not stuck.
        (select count(*) from creatives where render_status = 'ready' and youtube_video_id is null
           and (review_status is null or review_status = 'approved')
           -- Offer-change previews (lib/offerSwap) publish only when put live.
           and (offer_change_id is null or offer_change_id in (select id from offer_changes where status = 'publishing')))::int as rendered_not_on_youtube,
        -- Customer-uploaded videos waiting for an admin (a work item, like the refund queue).
        (select count(*) from creatives where review_status = 'pending_review')::int as videos_pending_review,
        (select count(*) from creatives where youtube_video_id is not null)::int as creatives_on_youtube,
        (select count(*) from youtube_channels where status = 'active')::int as advertiser_youtube_channels,
        -- Live campaigns with no ad attached: the shell-campaign failure this
        -- app shipped until 2026-10-24. Should be 0 forever; anything else
        -- means someone is paying for a campaign that cannot show an ad.
        (select count(*) from campaigns c where c.status = 'live'
           and not exists (select 1 from creatives cr
                            where cr.campaign_id = c.id
                              and cr.google_ad_resource_name is not null))::int as live_campaigns_without_ads,
        -- "Change my offer" (lib/offerSwap): live offers, ones Google is still
        -- reviewing, and Google's refusals in the last 30 days.
        (select count(*) from offer_changes where kind = 'offer' and status = 'live')::int as offer_changes_live,
        (select count(*) from offer_changes where status in ('publishing','pending_google'))::int as offer_changes_waiting_google,
        (select count(*) from offer_changes where status = 'disapproved' and updated_at > now() - interval '30 days')::int as offer_changes_disapproved_30d,
        (select count(*) from ad_accounts where status = 'active')::int as connected_ad_accounts,
        (select count(*) from ad_accounts where status = 'active' and billing_mode = 'platform')::int as platform_funded_accounts,
        (select count(*) from ad_accounts where status = 'active' and billing_mode = 'customer')::int as customer_funded_accounts,
        (select count(*) from ad_accounts where status = 'active' and billing_link_status in ('pending','invited'))::int as billing_link_incomplete,
        (select count(*) from ad_accounts where status = 'active' and billing_mode = 'platform' and billing_link_status = 'pending' and customer_id is not null)::int as platform_awaiting_card,
        (select count(*) from ad_accounts where status = 'active' and billing_mode = 'platform' and provision_status = 'pending' and customer_id is null)::int as platform_awaiting_account,
        (select count(*) from sessions where expires_at > now())::int as active_sessions,
        -- Revenue. Until subscriptions existed these were all structurally zero:
        -- every plan carried a monthly fee of 0 and no 'fee' ledger row was ever
        -- written, so "is this product earning anything" was unanswerable from
        -- the admin page. Admins' own payments are excluded: an admin only pays
        -- when testing as a customer at $0.50 (lib/testMode), which is not revenue;
        -- nor are an admin's test customers' (users.test_owner_id, 0030), nor
        -- 3PandaLabs' own internal accounts (users.is_internal, 0032): those pay
        -- full price but are the org paying itself, reported separately below;
        -- nor accounts an admin marked as test (users.marked_test, 0046).
        (select count(*) from subscriptions where status = 'active' and not cancel_at_period_end and (included_until is null or included_until <= now()) and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as paying_subscribers,
        -- The plan follows the running ad (0038, lib/planBilling): a plan
        -- stopping at period end (no ad running) or still in its included
        -- free month is not recurring revenue, so MRR and paying subscribers
        -- above skip both; they are counted here instead.
        (select count(*) from subscriptions where status in ('active','past_due') and cancel_at_period_end and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as plan_stopping_subscribers,
        (select count(*) from subscriptions where status in ('active','past_due') and not cancel_at_period_end and included_until > now() and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as plan_included_month_subscribers,
        (select count(*) from subscriptions where status = 'past_due' and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as past_due_subscribers,
        (select coalesce(sum(amount_minor), 0) from subscriptions where status in ('active','past_due') and not cancel_at_period_end and (included_until is null or included_until <= now()) and currency_code = 'INR' and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as mrr_minor_inr,
        (select coalesce(sum(amount_minor), 0) from subscriptions where status in ('active','past_due') and not cancel_at_period_end and (included_until is null or included_until <= now()) and currency_code = 'USD' and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as mrr_minor_usd,
        -- Prepaid balances the org is holding against platform-funded ad spend.
        -- This is money we owe as media, not revenue, and it was previously
        -- invisible on the admin page — the outstanding exposure under MCC.
        (select coalesce(sum(balance_minor), 0) from wallets where currency_code = 'INR')::int as wallet_balance_minor_inr,
        (select coalesce(sum(balance_minor), 0) from wallets where currency_code = 'USD')::int as wallet_balance_minor_usd,
        (select count(*) from offer_cycles where status in ('prompted','answered','previewed'))::int as offers_awaiting_reply,
        (select count(*) from offer_cycles where status = 'approved' and period_month = date_trunc('month', now()))::int as offers_approved_this_month,
        (select count(*) from purchases where status in ('paid','producing'))::int as cinematic_awaiting_production,
        (select count(*) from purchases where status = 'delivered')::int as cinematic_delivered,
        (select count(*) from purchases where status = 'failed')::int as cinematic_failed_unrefunded,
        (select coalesce(sum(amount_minor),0) from purchases where currency_code = 'INR' and status in ('paid','producing','delivered') and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as add_on_revenue_minor_inr,
        (select coalesce(sum(amount_minor),0) from purchases where currency_code = 'USD' and status in ('paid','producing','delivered') and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as add_on_revenue_minor_usd,
        -- Internal accounts (0032): the org advertising its own apps. Real
        -- charges, never revenue or traction; shown on their own.
        (select count(*) from users where is_internal and deleted_at is null)::int as internal_accounts,
        (select coalesce(sum(amount_minor), 0) from subscriptions where status in ('active','past_due') and not cancel_at_period_end and (included_until is null or included_until <= now()) and currency_code = 'INR' and user_id in (select id from users where is_internal))::int as internal_mrr_minor_inr,
        (select coalesce(sum(amount_minor), 0) from subscriptions where status in ('active','past_due') and not cancel_at_period_end and (included_until is null or included_until <= now()) and currency_code = 'USD' and user_id in (select id from users where is_internal))::int as internal_mrr_minor_usd,
        (select coalesce(sum(amount_minor),0) from purchases where currency_code = 'INR' and status in ('paid','producing','delivered') and user_id in (select id from users where is_internal))::int as internal_add_on_revenue_minor_inr,
        (select coalesce(sum(amount_minor),0) from purchases where currency_code = 'USD' and status in ('paid','producing','delivered') and user_id in (select id from users where is_internal))::int as internal_add_on_revenue_minor_usd,
        -- Leads from customers' SiteVault sites (0050, lib/leads). Real
        -- customers only (admins, test customers, internal and marked-test
        -- accounts excluded, like revenue); a lead no account matched is
        -- counted on its own (leads_unmatched, a work item: link the owner).
        (select count(*) from leads where user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as leads_total,
        (select count(*) from leads where created_at > now() - interval '30 days' and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as leads_30d,
        (select count(*) from leads where kind = 'quote' and created_at > now() - interval '30 days' and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as leads_quote_30d,
        (select count(*) from leads where kind = 'callback' and created_at > now() - interval '30 days' and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as leads_callback_30d,
        (select count(*) from leads where kind = 'booking' and created_at > now() - interval '30 days' and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as leads_booking_30d,
        (select count(*) from leads where campaign_id is not null and created_at > now() - interval '30 days' and user_id not in (select id from users where role = 'admin' or test_owner_id is not null or is_internal or marked_test or ${testEmailDomainSql()}))::int as leads_from_ads_30d,
        (select count(*) from leads where user_id is null)::int as leads_unmatched
    `);

    const database = await db.execute<DatabaseRow>(sql`
      select
        pg_database_size(current_database()) as size_bytes,
        pg_size_pretty(pg_database_size(current_database())) as size_pretty,
        (select count(*) from pg_stat_activity where datname = current_database())::int as connections
    `);

    // Shared 3PandaLabs account (AdVault + SiteVault): live accounts by where
    // they signed up and which apps they use (lib/sharedAccount, the
    // account_app_usage view). sitevaultOnly is the SiteVault-only-benefits pool.
    const usage = await accountUsageCounts(db);

    // Ambassador referrals per code (lib/ambassador/metrics.ts): aggregate counts only,
    // no user-level data. A new top-level key next to the shared envelope.
    const { referrals, ambassadorProgram } = await ambassadorMetrics(db);

    const c = counts.rows[0];
    const d = database.rows[0];
    const mem = process.memoryUsage();

    return {
      app: "advault",
      collectedAt: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      counts: {
        advertisers: c.advertisers,
        campaigns: c.campaigns,
        liveCampaigns: c.live_campaigns,
        creatives: c.creatives,
        renderedCreatives: c.rendered_creatives,
        failedCreatives: c.failed_creatives,
        // The one worth alerting on. A queue that climbs and never drains means
        // the advault-renderer container is down or crash-looping, and nothing
        // else in this envelope would show it — the API stays perfectly healthy
        // while every advertiser's video sits unrendered.
        queuedRenderJobs: c.queued_render_jobs,
        // The YouTube chain. renderedNotOnYouTube is the one to alert on: it
        // climbs silently while every other render metric looks healthy, and
        // every creative it counts is an ad that cannot be attached to a
        // campaign. liveCampaignsWithoutAds should be 0 forever — anything
        // else is a campaign that is budgeted and cannot show an ad.
        queuedYoutubeUploads: c.queued_youtube_uploads,
        failedYoutubeUploads: c.failed_youtube_uploads,
        renderedNotOnYouTube: c.rendered_not_on_youtube,
        videosPendingReview: c.videos_pending_review,
        creativesOnYouTube: c.creatives_on_youtube,
        advertiserYoutubeChannels: c.advertiser_youtube_channels,
        liveCampaignsWithoutAds: c.live_campaigns_without_ads,
        offerChangesLive: c.offer_changes_live,
        offerChangesWaitingGoogle: c.offer_changes_waiting_google,
        offerChangesDisapproved30d: c.offer_changes_disapproved_30d,
        connectedAdAccounts: c.connected_ad_accounts,
        // The split that says how much of the org's money is at risk.
        // platformFunded accounts spend from AdVault's payments account and are
        // recovered from wallets; customerFunded ones cost the org nothing.
        platformFundedAccounts: c.platform_funded_accounts,
        customerFundedAccounts: c.customer_funded_accounts,
        // A work item, not a statistic: customers waiting on an operator to
        // add their Mercury card in Google Ads before they can launch.
        platformAwaitingCard: c.platform_awaiting_card,
        // Earlier step: the operator still has to create the account itself,
        // because Google won't let the MCC create accounts until $1,000 spend.
        platformAwaitingAccount: c.platform_awaiting_account,
        // The onboarding funnel's leak, and the second thing worth alerting on.
        // These advertisers finished signup, got an ad account, and then never
        // completed the Google billing step — so they can never launch and
        // nothing else in this envelope would reveal it. A number that grows
        // rather than drains means the invitation email or the billing deep
        // link is broken.
        billingLinkIncomplete: c.billing_link_incomplete,
        activeSessions: c.active_sessions,
        // Revenue. `payingSubscribers` is the single number that says whether
        // this product is a business yet — it was structurally 0 before
        // subscriptions existed, and nothing on the admin page said so.
        payingSubscribers: c.paying_subscribers,
        pastDueSubscribers: c.past_due_subscribers,
        // The plan follows the running ad (0038): no ad running = stopping at
        // period end; first month included = $0 until it ends.
        planStoppingSubscribers: c.plan_stopping_subscribers,
        planIncludedMonthSubscribers: c.plan_included_month_subscribers,
        mrrMinorInr: c.mrr_minor_inr,
        mrrMinorUsd: c.mrr_minor_usd,
        // Prepaid ad balances held on behalf of platform-funded advertisers.
        // Money owed as media, not revenue — and the org's outstanding exposure
        // under the MCC, which had no representation here at all.
        walletBalanceMinorInr: c.wallet_balance_minor_inr,
        walletBalanceMinorUsd: c.wallet_balance_minor_usd,
        // The offer loop's health. Awaiting-reply climbing while approved stays
        // flat means the WhatsApp conversation is going out and landing nowhere,
        // which no other number here would show.
        offersAwaitingReply: c.offers_awaiting_reply,
        offersApprovedThisMonth: c.offers_approved_this_month,
        cinematicAwaitingProduction: c.cinematic_awaiting_production,
        cinematicDelivered: c.cinematic_delivered,
        // Paid for, production exhausted its retries, nothing delivered. This
        // is the only number here that is a REFUND QUEUE rather than a
        // statistic, and nothing else in the system will notice it — a value
        // above zero means someone is owed money back right now.
        cinematicFailedUnrefunded: c.cinematic_failed_unrefunded,
        addOnRevenueMinorInr: c.add_on_revenue_minor_inr,
        addOnRevenueMinorUsd: c.add_on_revenue_minor_usd,
        // 3PandaLabs' own accounts (0032): money the org paid itself. Kept out
        // of every revenue / subscriber number above.
        internalAccounts: c.internal_accounts,
        internalMrrMinorInr: c.internal_mrr_minor_inr,
        internalMrrMinorUsd: c.internal_mrr_minor_usd,
        internalAddOnRevenueMinorInr: c.internal_add_on_revenue_minor_inr,
        internalAddOnRevenueMinorUsd: c.internal_add_on_revenue_minor_usd,
        // `advertisers` above counts every users row, which since 2026-11-16
        // includes accounts made on SiteVault. These split it (deleted
        // accounts excluded): where each signed up, and which apps it uses
        // (first campaign / first website, see CLAUDE.md "One 3PandaLabs account").
        accountsSignedUpOnAdvault: usage.signedUpOnAdvault,
        accountsSignedUpOnSitevault: usage.signedUpOnSitevault,
        accountsAdvaultOnly: usage.advaultOnly,
        accountsSitevaultOnly: usage.sitevaultOnly,
        accountsUsingBoth: usage.both,
        accountsUsingNeither: usage.neither,
        // Leads inbox (lib/leads): real customers' leads; unmatched = no owner found.
        leadsTotal: c.leads_total,
        leadsLast30Days: c.leads_30d,
        leadsQuotesLast30Days: c.leads_quote_30d,
        leadsCallbacksLast30Days: c.leads_callback_30d,
        leadsBookingsLast30Days: c.leads_booking_30d,
        leadsFromAdsLast30Days: c.leads_from_ads_30d,
        leadsUnmatched: c.leads_unmatched,
      },
      traffic: {
        // Rolling 60 minutes, in-process — see metrics/collector.ts. Resets on
        // restart, and counts only this replica.
        apiRequestsLastHour: requestsLastHour(),
      },
      process: {
        // API container only. The renderer is a separate container with no HTTP
        // surface, so its RAM and CPU show up in the host totals from
        // node-exporter, not here.
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        cpuPercentOfOneCore: cpuPercentOfOneCore(),
      },
      database: {
        sizeBytes: Number(d.size_bytes),
        sizePretty: d.size_pretty,
        connections: d.connections,
      },
      referrals,
      ambassadorProgram,
    };
  });
}
