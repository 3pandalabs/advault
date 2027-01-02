import cors, { type FastifyCorsOptions } from "@fastify/cors";
import Fastify, { type FastifyError, type FastifyRequest } from "fastify";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { authPlugin } from "./auth/plugin.js";
import { env } from "./env.js";
import { corsOrigins } from "./lib/contact.js";
import { recordRequest, startCpuSampler } from "./metrics/collector.js";
import { adAccountRoutes } from "./routes/adAccounts.js";
import { adMetricsRoutes } from "./routes/adMetrics.js";
import { adminInsightsRoutes } from "./routes/adminInsights.js";
import { adminCashflowRoutes } from "./routes/adminCashflow.js";
import { assetRoutes } from "./routes/assets.js";
import { authRoutes } from "./routes/auth.js";
import { testCustomerRoutes } from "./routes/testCustomers.js";
import { billingRoutes } from "./routes/billing.js";
import { stripeWebhookRoutes } from "./routes/stripeWebhook.js";
import { campaignRoutes } from "./routes/campaigns.js";
import { targetingRoutes } from "./routes/targeting.js";
import { websiteRoutes } from "./routes/website.js";
import { websiteEditorRoutes } from "./routes/websiteEditor.js";
import { beforeAfterRoutes } from "./routes/beforeAfter.js";
import { campaignOfferRoutes } from "./routes/campaignOffer.js";
import { offerChangeRoutes } from "./routes/offerChanges.js";
import { badgeRoutes } from "./routes/badges.js";
import { categoryExtrasRoutes } from "./routes/categoryExtras.js";
import { creativeRoutes } from "./routes/creatives.js";
import { uploadRoutes } from "./routes/uploads.js";
import { videoReviewRoutes } from "./routes/videoReviews.js";
import { reportRoutes } from "./routes/reports.js";
import { contactRoutes } from "./routes/contact.js";
import { funnelRoutes } from "./routes/funnel.js";
import { funnelEventRoutes } from "./routes/funnelEvents.js";
import { startFunnelEventsPurge } from "./lib/funnelEvents/index.js";
import { adminMetaAdsRoutes } from "./routes/adminMetaAds.js";
import { siteVisitRoutes } from "./routes/siteVisits.js";
import { adminUserRoutes } from "./routes/adminUsers.js";
import { spendApprovalRoutes } from "./routes/spendApproval.js";
import { adminInternalCampaignRoutes } from "./routes/adminInternalCampaigns.js";
import { newAdRoutes } from "./routes/newAds.js";
import { startSiteOfferSweep } from "./lib/siteOffer/index.js";
import { startWebsiteSweep } from "./lib/websiteFee/index.js";
import { startSiteVideoSweep } from "./lib/siteVideo/index.js";
import { launchRoutes } from "./routes/launch.js";
import { metaAdsRoutes } from "./routes/metaAds.js";
import { indiaPilotRoutes } from "./routes/indiaPilot.js";
import { campaignRunStateRoutes } from "./routes/campaignRunState.js";
import { startPlanBillingSweep } from "./lib/planBilling/index.js";
import { metricsRoutes } from "./routes/metrics.js";
import { subscriptionRoutes } from "./routes/subscriptions.js";
import { cinematicRoutes } from "./routes/cinematic.js";
import { offerRoutes } from "./routes/offers.js";
import { youtubeRoutes } from "./routes/youtube.js";
import { sitevaultAuthRoutes } from "./routes/sitevaultAuth.js";
import { referralRoutes } from "./routes/referrals.js";
import { sitevaultReferralRoutes } from "./routes/referrals.js";
import { signinHandoffRoutes } from "./routes/signinHandoff.js";
import { sitevaultLeadRoutes } from "./routes/sitevaultLeads.js";
import { leadRoutes } from "./routes/leads.js";
import { placeRoutes } from "./routes/places.js";
import { db } from "./db/index.js";

const app = Fastify({
  logger: true,
  // Coolify's Traefik terminates TLS and proxies over the private Docker
  // network, so the socket's remote address is always the proxy. Without this,
  // req.ip is useless for rate limiting or any per-client accounting.
  trustProxy: true,
}).withTypeProvider<ZodTypeProvider>();

app.setValidatorCompiler(validatorCompiler);
app.setSerializerCompiler(serializerCompiler);

// Payment webhooks are authenticated by an HMAC over the EXACT bytes received.
// Fastify's default JSON parser would hand the route a parsed object, and an
// HMAC recomputed over a re-serialised body never matches — different
// whitespace, different key order. So keep the raw string alongside the parsed
// body and let lib/payments verify against it.
//
// Scoped to routes that opt in via `config.rawBody`, so normal routes keep the
// default parser and pay nothing for this.
app.addContentTypeParser(
  "application/json",
  { parseAs: "string" },
  (req, body: string, done) => {
    if ((req.routeOptions?.config as { rawBody?: boolean } | undefined)?.rawBody) {
      (req as unknown as { rawBody: string }).rawBody = body;
    }
    try {
      done(null, body.length ? JSON.parse(body) : undefined);
    } catch (err) {
      done(err as Error, undefined);
    }
  },
);

// 3pandalabs.com may post its contact form; nothing else (lib/contact corsOrigins).
await app.register(cors, () => (req: FastifyRequest, cb: (err: Error | null, opts: FastifyCorsOptions) => void) =>
  cb(null, { origin: corsOrigins(req.url, env.CORS_ORIGINS), credentials: true }),
);
await app.register(authPlugin);

app.get("/health", async () => ({ ok: true }));

// Feeds the rolling requests-per-hour figure behind GET /metrics. Both ops
// endpoints are excluded so dashboard polling and container health checks don't
// register as app traffic.
startCpuSampler();
// Offer combo: retries website offers SiteVault hasn't accepted yet. In the
// API, not the renderer, because only advault-api holds SITEVAULT_INTERNAL_TOKEN;
// a second replica would only repeat pushes SiteVault dedupes by purchase id.
startSiteOfferSweep();
startWebsiteSweep();
startSiteVideoSweep();
startPlanBillingSweep();
// First-party funnel events older than 90 days (0063).
startFunnelEventsPurge();
app.addHook("onResponse", async (req) => {
  if (req.url !== "/metrics" && req.url !== "/health") recordRequest();
});

app.setErrorHandler((err: FastifyError & { code?: string }, req, reply) => {
  // Postgres unique_violation — e.g. a race reconnecting the same ad account —
  // is a conflict, not a server fault.
  if (err.code === "23505") {
    return reply.code(409).send({ error: "conflict" });
  }
  // A CHECK constraint rejecting a value means the request body was invalid in
  // a way the Zod schema didn't catch (usually a cross-field rule, like an
  // empty target ZIP array reaching campaigns_zips_check).
  if (err.code === "23514") {
    return reply.code(400).send({ error: "invalid_request" });
  }
  if (err.validation) {
    return reply.code(400).send({ error: "invalid_request", details: err.validation });
  }
  // Anything Fastify itself rejected before the handler ran — an empty body
  // declared as application/json, an unsupported content type, a payload over
  // the limit. These carry a 4xx statusCode already, and answering
  // "internal_error" for them actively misleads: it points debugging at the
  // server when the request was malformed.
  const status = err.statusCode ?? 500;
  if (status < 500) {
    return reply.code(status).send({ error: err.code ?? "bad_request" });
  }
  req.log.error(err);
  return reply.code(status).send({ error: "internal_error" });
});

await app.register(authRoutes);
await app.register(signinHandoffRoutes);
await app.register(testCustomerRoutes);
// Pricing + wallet + payment webhooks. The /pricing routes inside are
// deliberately public — the landing-page calculator is the top of the funnel
// and must work before signup.
await app.register(billingRoutes);
await app.register(stripeWebhookRoutes);
await app.register(subscriptionRoutes);
await app.register(cinematicRoutes);
await app.register(offerRoutes);
await app.register(assetRoutes);
await app.register(campaignRoutes);
await app.register(targetingRoutes);
await app.register(websiteRoutes);
await app.register(websiteEditorRoutes);
await app.register(beforeAfterRoutes);
await app.register(campaignOfferRoutes);
await app.register(offerChangeRoutes);
await app.register(badgeRoutes);
await app.register(categoryExtrasRoutes);
await app.register(creativeRoutes);
await app.register(uploadRoutes);
await app.register(newAdRoutes);
await app.register(adAccountRoutes);
// Read-only ad performance (from campaign_daily_metrics, never Google directly).
await app.register(adMetricsRoutes);
await app.register(adminInsightsRoutes);
await app.register(adminCashflowRoutes);
// Admin review queue for customer-uploaded videos.
await app.register(videoReviewRoutes);
await app.register(adminUserRoutes);
await app.register(adminInternalCampaignRoutes);
await app.register(spendApprovalRoutes);
// "Report this ad" (public) + admin reports, takedown and wording review.
await app.register(reportRoutes);
// Public contact form: emails CONTACT_EMAIL, stores nothing.
await app.register(contactRoutes);
// Public ad-click visit counter (0045): no session, no IP stored.
await app.register(siteVisitRoutes);
await app.register(funnelRoutes);
await app.register(funnelEventRoutes);
await app.register(adminMetaAdsRoutes);
// SiteVault checks AdVault logins here (same email + password on both).
await app.register(sitevaultAuthRoutes, { db });
await app.register(sitevaultReferralRoutes, { db });
await app.register(referralRoutes, { db });
// Leads from customers' SiteVault sites (lib/leads): internal store + the owner's inbox.
await app.register(sitevaultLeadRoutes, { db });
await app.register(leadRoutes, { db });
// "Find my business on Google" (lib/places; hidden when GOOGLE_PLACES_API_KEY is unset).
await app.register(placeRoutes);
// Registered last and on its own, because it is the only route in this app
// that spends an advertiser's money. Keeping it visibly separate in this list
// is deliberate — see routes/launch.ts.
await app.register(youtubeRoutes);
await app.register(launchRoutes);
// Meta (Facebook + Instagram) ads, admin-only and off unless META_ADS_MODE=admin.
await app.register(metaAdsRoutes);
// India pilot step 1 (lib/india): admin-only preview, off unless INDIA_PILOT_MODE=admin.
await app.register(indiaPilotRoutes);
await app.register(campaignRunStateRoutes);
await app.register(metricsRoutes);

app.listen({ port: env.PORT, host: "0.0.0.0" }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
