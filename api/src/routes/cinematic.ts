import { assertAdvaultMayCharge } from "../lib/india/chargeGuard.js";
import { answerableCallToAction } from "../lib/script/cta.js";
import { onOfferChangePaid } from "../lib/offerSwap/index.js";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { customerFlowRole } from "../lib/testMode/index.js";
import { requireAuth } from "../auth/plugin.js";
import { db } from "../db/index.js";
import { purchases, users } from "../db/schema.js";
import { loadOwnedCampaign } from "../lib/ownership.js";
import {
  ADD_ONS,
  addOnByKey,
  chargeMinor,
  formatMinor,
  isCurrency,
  maybeAddOnFor,
  type Currency,
} from "../lib/pricing/index.js";
import { providerByName, providerFor } from "../lib/payments/index.js";
import { pushSiteOfferSoon } from "../lib/siteOffer/index.js";
import { publishPaidWebsiteSoon } from "../lib/websiteFee/index.js";
import { recordCommissionSafely } from "../lib/referrals/index.js";
import { stripeEventFacts } from "../lib/referrals/stripeEvent.js";
import {
  createPurchase,
  markPurchasePaid,
  packCreditsLeft,
  quoteFor,
  NoSuchAddOn,
} from "../lib/cinematic/index.js";
import { isCinematicConfigured } from "../lib/ai/cinematic/index.js";
import { REAL_PHOTO_CLOSE_SECONDS } from "../lib/cinematic/policy.js";
import { CinematicBriefError, generateCinematicBrief } from "../lib/cinematic/brief.js";

// VIDEO BUNDLE add-on (internally still "cinematic": routes, SKUs, tables).
// Not to be confused with the cinematic OPENER shot that every $10 ad now
// starts with (render/cinematic.ts) — that one is always on.
//
// PAUSED 2026-11-15 (Anil): since the $10 ad got its own cinematic opener,
// a standalone fully-generated ad adds little for customers, and real photos
// are what build trust. New sales are off unless VIDEO_BUNDLE_SALES=on.
// While paused: no price card, no new packs, and new orders only for
// customers who still hold unspent 3-pack credits (paid for, so honoured).
// Past orders, delivery, refunds and the webhook keep working. TODO recheck.
export const videoBundleSalesOpen = () => process.env.VIDEO_BUNDLE_SALES === "on";

const WEB_ORIGIN = process.env.WEB_ORIGIN ?? "https://advault.3pandalabs.com";

function publicPurchase(row: typeof purchases.$inferSelect) {
  return {
    id: row.id,
    addOnKey: row.addOnKey,
    sku: row.sku,
    campaignId: row.campaignId,
    currency: row.currencyCode,
    amountMinor: row.amountMinor,
    display: { amount: formatMinor(row.amountMinor, row.currencyCode as Currency) },
    status: row.status,
    attempts: row.attempts,
    // lastError is deliberately included: when someone has paid and not
    // received an ad, hiding the reason from them is the wrong default.
    lastError: row.lastError,
    paidAt: row.paidAt,
    deliveredAt: row.deliveredAt,
    createdAt: row.createdAt,
  };
}

export async function cinematicRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------------
  // Public: the add-on price card. Top of the funnel, no user data.
  // ---------------------------------------------------------------------
  app.get(
    "/add-ons",
    { schema: { querystring: z.object({ currency: z.string().default("USD") }) } },
    async (req, reply) => {
      const { currency } = req.query as { currency: string };
      if (!isCurrency(currency)) return reply.code(400).send({ error: "unsupported_currency" });

      if (!videoBundleSalesOpen()) return [];
      return Object.values(ADD_ONS)
        .filter((a) => a.currency === currency && a.sku === "cinematic")
        .map((a) => ({
          key: a.key,
          sku: a.sku,
          label: a.label,
          blurb: a.blurb,
          currency: a.currency,
          priceMinor: a.priceMinor,
          firstPurchasePriceMinor: a.firstPurchasePriceMinor,
          generatedSeconds: a.generatedSeconds,
          totalSeconds: a.generatedSeconds + REAL_PHOTO_CLOSE_SECONDS,
          display: {
            price: formatMinor(a.priceMinor, a.currency),
            firstPurchasePrice: formatMinor(a.firstPurchasePriceMinor, a.currency),
          },
          // Whether one could actually be produced right now. A price card
          // that offers something the deployment cannot make is worse than an
          // empty one — the customer pays and then waits for a refund.
          available: isCinematicConfigured(),
        }));
    },
  );

  // Everything below is the advertiser's own.
  app.register(async (scoped) => {
    scoped.addHook("onRequest", requireAuth);

    // -------------------------------------------------------------------
    // What THIS advertiser pays. Separate from /add-ons because the intro
    // price depends on their purchase history, which is not public data.
    // -------------------------------------------------------------------
    scoped.get("/cinematic/quote", async (req) => {
      const quote = await quoteFor(req.userId!, "cinematic");
      const open = videoBundleSalesOpen();
      const listPack = open ? maybeAddOnFor(quote.currency, "cinematic_pack") : null;
      // Admin "Test as customer": the pack is charged at the test price too.
      const pack = listPack ? { ...listPack, priceMinor: chargeMinor(listPack.priceMinor, quote.testMode) } : null;
      const creditsLeft = await packCreditsLeft(req.userId!);
      return {
        // Unspent 3-pack credits; while > 0 an order costs nothing more.
        creditsLeft,
        pack: pack
          ? {
              addOnKey: pack.key,
              credits: pack.credits ?? 3,
              priceMinor: pack.priceMinor,
              display: {
                price: formatMinor(pack.priceMinor, pack.currency),
                each: formatMinor(Math.round(pack.priceMinor / (pack.credits ?? 3)), pack.currency),
              },
            }
          : null,
        addOnKey: quote.addOn.key,
        currency: quote.currency,
        amountMinor: quote.amountMinor,
        listPriceMinor: quote.addOn.priceMinor,
        isFirstPurchase: quote.isFirstPurchase,
        generatedSeconds: quote.addOn.generatedSeconds,
        totalSeconds: quote.addOn.generatedSeconds + REAL_PHOTO_CLOSE_SECONDS,
        available: isCinematicConfigured() && (open || creditsLeft > 0),
        display: {
          amount: formatMinor(quote.amountMinor, quote.currency),
          listPrice: formatMinor(quote.addOn.priceMinor, quote.currency),
        },
      };
    });

    scoped.post(
      "/cinematic/orders",
      {
        schema: {
          body: z.object({
            campaignId: z.string().uuid(),
            // What the advertiser wants to say, in their own words. The single
            // most valuable input to the whole product — the translation layer
            // turns it into cinematography, and it cannot invent what the
            // advertiser never said.
            description: z.string().min(20).max(2000),
            aspectRatio: z.enum(["16:9", "9:16"]).default("9:16"),
          }),
        },
      },
      async (req, reply) => {
        const body = req.body as {
          campaignId: string;
          description: string;
          aspectRatio: "16:9" | "9:16";
        };

        // Refuse BEFORE taking money rather than refunding after. There is no
        // degraded cinematic ad to fall back to — that is the entire product
        // distinction — so an unconfigured vendor means no sale, not a cheaper
        // one.
        if (!isCinematicConfigured()) {
          return reply.code(503).send({ error: "cinematic_unavailable" });
        }
        if (!videoBundleSalesOpen() && (await packCreditsLeft(req.userId!)) === 0) {
          return reply.code(410).send({ error: "video_bundle_paused" });
        }

        const campaign = await loadOwnedCampaign(body.campaignId, req.userId!, reply);
        if (!campaign) return;

        const quote = await quoteFor(req.userId!, "cinematic");
        const [user] = await db.select().from(users).where(eq(users.id, req.userId!)).limit(1);
        // An admin testing as a customer pays like one (lib/testMode).
        const actsAsAdmin = (await customerFlowRole(req)) === "admin";

        // The shot plan is written HERE, by the API (which holds the Anthropic
        // key; the renderer does not), before any money moves: a brief that
        // can't be written is a refused order, not a refund later. The
        // renderer uses the stored brief (render/cinematic.ts).
        let brief;
        try {
          brief = await generateCinematicBrief(
            {
              businessName: campaign.businessName,
              businessCategory: campaign.businessCategory,
              description: body.description,
              offerDetails: campaign.offerDetails,
              callToAction: answerableCallToAction(campaign.callToAction),
              aspectRatio: "9:16",
              addOn: quote.addOn,
              realAssetCount: 1,
            },
            (msg, extra) => req.log.warn({ extra }, msg),
          );
        } catch (err) {
          req.log.error({ err }, "cinematic brief failed at order time");
          // The reason goes back to the page: without it a failed order is
          // undiagnosable from outside the server. No secrets in these messages.
          return reply.code(502).send({
            error: "brief_failed",
            detail: err instanceof CinematicBriefError ? `${err.code}: ${err.message}` : String(err).slice(0, 300),
          });
        }

        // A pack credit pays for it: no checkout. The advisory lock makes two
        // orders pressed at once unable to spend the same last credit.
        if (!actsAsAdmin) {
          const viaCredit = await db.transaction(async (tx) => {
            await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${req.userId!}))`);
            if ((await packCreditsLeft(req.userId!, tx)) < 1) return null;
            const [row] = await tx
              .insert(purchases)
              .values({
                userId: req.userId!,
                campaignId: campaign.id,
                addOnKey: quote.addOn.key,
                sku: "cinematic",
                currencyCode: quote.addOn.currency,
                amountMinor: 0,
                provider: "pack",
                status: "paid",
                paidAt: new Date(),
                brief: { description: body.description, brief },
              })
              .returning();
            return row;
          });
          if (viaCredit) {
            return reply.code(201).send({
              purchase: publicPurchase(viaCredit),
              checkout: { provider: "pack", redirectUrl: null, clientPayload: null },
            });
          }
        }

        let purchase;
        try {
          await assertAdvaultMayCharge(req.userId!); // India pilot: AdVault never charges an IN account
          purchase = await createPurchase({
            userId: req.userId!,
            campaignId: campaign.id,
            addOnKey: quote.addOn.key,
            amountMinor: quote.amountMinor,
            provider: providerFor(quote.currency).name,
          });
        } catch (err) {
          if (err instanceof NoSuchAddOn) {
            return reply.code(400).send({ error: "no_such_add_on" });
          }
          throw err;
        }

        // Admins test for free: the order is paid on creation and goes
        // straight to production (same as admin photo ads, which skip the $10).
        if (actsAsAdmin) {
          const [paid] = await db
            .update(purchases)
            .set({
              amountMinor: 0,
              provider: "manual",
              status: "paid",
              brief: { description: body.description, brief },
              updatedAt: new Date(),
            })
            .where(eq(purchases.id, purchase.id))
            .returning();
          return reply.code(201).send({
            purchase: publicPurchase(paid),
            checkout: { provider: "manual", redirectUrl: null, clientPayload: null },
          });
        }

        // The description rides on the purchase rather than the campaign: two
        // orders for the same campaign are two different ads, and overwriting
        // the campaign would make the second one silently reuse the first's
        // brief.
        await db
          .update(purchases)
          .set({
            // Both formats are always made; aspectRatio is accepted and ignored.
            brief: { description: body.description, brief },
            updatedAt: new Date(),
          })
          .where(eq(purchases.id, purchase.id));

        await assertAdvaultMayCharge(req.userId!); // India pilot: AdVault never charges an IN account
        const provider = providerFor(quote.currency);
        const session = await provider.createCheckout({
          paymentId: purchase.id,
          amountMinor: quote.amountMinor,
          currency: quote.currency,
          purpose: "add_on",
          testMode: quote.testMode,
          internal: quote.internal,
          internalLabel: quote.internalLabel,
          userEmail: user?.email ?? "",
          // The cinematic page lists the order and polls its status.
          returnUrl: `${WEB_ORIGIN}/dashboard/cinematic?order=${purchase.id}`,
        });

        await db
          .update(purchases)
          .set({ providerRef: session.providerRef, updatedAt: new Date() })
          .where(eq(purchases.id, purchase.id));

        return reply.code(201).send({
          purchase: publicPurchase({ ...purchase, providerRef: session.providerRef }),
          checkout: {
            provider: provider.name,
            redirectUrl: session.redirectUrl,
            clientPayload: session.clientPayload,
          },
        });
      },
    );

    // The 3-pack: paid up front, films nothing itself, grants credits that
    // the order route above spends. US only (no INR pack in the price list).
    scoped.post("/cinematic/packs", async (req, reply) => {
      if (!videoBundleSalesOpen()) return reply.code(410).send({ error: "video_bundle_paused" });
      if (!isCinematicConfigured()) {
        return reply.code(503).send({ error: "cinematic_unavailable" });
      }
      const quote = await quoteFor(req.userId!, "cinematic_pack").catch(() => null);
      if (!quote?.addOn) return reply.code(404).send({ error: "not_sold_here" });
      const [user] = await db.select().from(users).where(eq(users.id, req.userId!)).limit(1);
      await assertAdvaultMayCharge(req.userId!); // India pilot: AdVault never charges an IN account
      const purchase = await createPurchase({
        userId: req.userId!,
        addOnKey: quote.addOn.key,
        amountMinor: quote.amountMinor,
        provider: providerFor(quote.currency).name,
      });
      await assertAdvaultMayCharge(req.userId!); // India pilot: AdVault never charges an IN account
      const provider = providerFor(quote.currency);
      const session = await provider.createCheckout({
        paymentId: purchase.id,
        amountMinor: quote.amountMinor,
        currency: quote.currency,
        purpose: "add_on",
        testMode: quote.testMode,
        internal: quote.internal,
        internalLabel: quote.internalLabel,
        userEmail: user?.email ?? "",
        returnUrl: `${WEB_ORIGIN}/dashboard/cinematic?pack=${purchase.id}`,
      });
      await db
        .update(purchases)
        .set({ providerRef: session.providerRef, updatedAt: new Date() })
        .where(eq(purchases.id, purchase.id));
      return reply.code(201).send({
        purchase: publicPurchase({ ...purchase, providerRef: session.providerRef }),
        checkout: { provider: provider.name, redirectUrl: session.redirectUrl, clientPayload: session.clientPayload },
      });
    });

    scoped.get("/cinematic/orders", async (req) => {
      const rows = await db
        .select()
        .from(purchases)
        .where(and(eq(purchases.userId, req.userId!), eq(purchases.sku, "cinematic")))
        .orderBy(desc(purchases.createdAt));
      return rows.map(publicPurchase);
    });

    scoped.get(
      "/cinematic/orders/:purchaseId",
      { schema: { params: z.object({ purchaseId: z.string().uuid() }) } },
      async (req, reply) => {
        const { purchaseId } = req.params as { purchaseId: string };
        const [row] = await db
          .select()
          .from(purchases)
          .where(and(eq(purchases.id, purchaseId), eq(purchases.userId, req.userId!)))
          .limit(1);
        if (!row) return reply.code(404).send({ error: "not_found" });
        return publicPurchase(row);
      },
    );
  });

  // ---------------------------------------------------------------------
  // Webhook. Unauthenticated by necessity; the signature IS the auth.
  //
  // Separate from /webhooks/subscriptions because the id in provider metadata
  // means a different thing here — it is a purchase, not an invoice, and there
  // is no renewal indirection to resolve. Sharing the route would mean one
  // handler guessing which table an id belongs to.
  // ---------------------------------------------------------------------
  app.post(
    "/webhooks/purchases/:provider",
    {
      schema: { params: z.object({ provider: z.enum(["razorpay", "stripe"]) }) },
      config: { rawBody: true },
    },
    async (req, reply) => {
      const { provider: name } = req.params as { provider: string };
      const provider = providerByName(name);
      if (!provider) return reply.code(404).send({ error: "unknown_provider" });

      const raw = (req as { rawBody?: string }).rawBody;
      if (!raw) return reply.code(400).send({ error: "missing_raw_body" });

      const event = provider.verifyWebhook(raw, req.headers as Record<string, string | undefined>);
      if (!event) {
        req.log.warn({ provider: name }, "rejected an unverified purchase webhook");
        return reply.code(400).send({ error: "invalid_signature" });
      }

      const [purchase] = await db
        .select()
        .from(purchases)
        .where(eq(purchases.id, event.paymentId))
        .limit(1);
      if (!purchase) return reply.code(404).send({ error: "unknown_purchase" });

      if (event.status !== "paid") {
        await db
          .update(purchases)
          .set({
            status: event.status === "cancelled" ? "cancelled" : "pending",
            lastError: `payment ${event.status}`,
            updatedAt: new Date(),
          })
          .where(eq(purchases.id, purchase.id));
        return reply.code(200).send({ ok: true });
      }

      // A mismatch against what we quoted is not something to reconcile
      // silently — it means the price list and the provider's price object
      // have drifted, and the customer agreed to one of the two numbers.
      if (event.amountMinor !== purchase.amountMinor || event.currency !== purchase.currencyCode) {
        req.log.error(
          {
            purchaseId: purchase.id,
            expected: { amount: purchase.amountMinor, currency: purchase.currencyCode },
            received: { amount: event.amountMinor, currency: event.currency },
          },
          "purchase webhook amount did not match the quote",
        );
        return reply.code(409).send({ error: "amount_mismatch" });
      }

      const result = await markPurchasePaid({
        purchaseId: purchase.id,
        externalRef: `${provider.name}:${event.providerRef}`,
      });
      // Offer combo: put the offer on the SiteVault site AFTER the payment is
      // recorded, without awaiting it. A SiteVault failure must never fail or
      // delay the purchase; lib/siteOffer records it and its sweep retries.
      if (!result.alreadyApplied && purchase.siteOfferMode) pushSiteOfferSoon(purchase.id);
      // $10 website fee: publish the SiteVault site the same way (lib/websiteFee).
      if (!result.alreadyApplied && purchase.sku === "website") publishPaidWebsiteSoon(purchase.id);
      // "Change my offer" $2 (lib/offerSwap): publish the re-cut. Idempotent.
      if (purchase.sku === "offer_change") {
        await onOfferChangePaid(purchase.id).catch((err) =>
          req.log.error({ err, purchaseId: purchase.id }, "offer change publish after payment failed"),
        );
      }
      // Referral program (lib/referrals): every purchase is our revenue (ads,
      // website fee, offer add-ons; no ad budget is sold here). Never throws.
      if (!result.alreadyApplied && provider.name === "stripe") {
        await recordCommissionSafely(
          db,
          {
            customerUserId: purchase.userId,
            app: "advault",
            sourceKind: "purchase",
            sourceId: purchase.id,
            ...stripeEventFacts(event.raw),
            currency: purchase.currencyCode,
            grossMinor: purchase.amountMinor,
            revenueMinor: purchase.amountMinor,
          },
          (m) => req.log.info(m),
        );
      }
      return reply.code(200).send({ ok: true, alreadyApplied: result.alreadyApplied });
    },
  );
}
