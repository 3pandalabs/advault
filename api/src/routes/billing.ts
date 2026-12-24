import { assertAdvaultMayCharge } from "../lib/india/chargeGuard.js";
import { unfreezeCardsForUser } from "../lib/billing/managedCard.js";
import { resumeAfterTopUp } from "../lib/planBilling/resume.js";
import { respreadForUser } from "../lib/schedule/respread.js";
import { budgetState, minTopupMinor } from "../lib/wallet/runway.js";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAdmin, requireAuth } from "../auth/plugin.js";
import { db } from "../db/index.js";
import { recordCommissionSafely } from "../lib/referrals/index.js";
import { recordPaymentSafely as recordAmbassadorPayment } from "../lib/ambassador/index.js";
import { stripeEventFacts } from "../lib/referrals/stripeEvent.js";
import { adAccounts, campaigns, payments, users } from "../db/schema.js";
import { env } from "../env.js";
import { invoiceShapeFor } from "../lib/billing/policy.js";
import {
  applyEntry,
  DuplicateLedgerEntry,
  ensureWallet,
  getBalance,
  listEntries,
  sumEntriesByType,
  sumSpendByPlatform,
} from "../lib/wallet/index.js";
import { providerByName, providerFor } from "../lib/payments/index.js";
import { chargeMinor } from "../lib/pricing/index.js";
import { billingIdentity } from "../lib/testMode/index.js";
import {
  addOnFor,
  effectiveMonthlyFeeMinor,
  estimateReach,
  formatMinor,
  isCurrency,
  monthlyQuoteMinor,
  planByKey,
  planFor,
  type Currency,
} from "../lib/pricing/index.js";

export async function billingRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------------
  // Public: pricing + the landing page calculator.
  //
  // Unauthenticated on purpose — the calculator is the top of the funnel and
  // must work before signup. It exposes only modelled arithmetic, no user data.
  // Registered before the auth hook below.
  // ---------------------------------------------------------------------
  app.get(
    "/pricing",
    { schema: { querystring: z.object({ currency: z.string().default("USD") }) } },
    async (req, reply) => {
      const { currency } = req.query as { currency: string };
      if (!isCurrency(currency)) return reply.code(400).send({ error: "unsupported_currency" });

      const offer = planFor(currency, "offer");
      const managed = planFor(currency, "managed");
      const shape = (p: typeof offer) => ({
        key: p.key,
        line: p.line,
        label: p.label,
        blurb: p.blurb,
        currency: p.currency,
        monthlyFeeMinor: p.monthlyFeeMinor,
        includedCreativesPerMonth: p.includedCreativesPerMonth,
        suggestedAdBudgetMinor: p.suggestedAdBudgetMinor,
        minDailyBudgetMinor: p.minDailyBudgetMinor,
        // The all-in figure a platform-billed advertiser is quoted. The offer
        // line buys no media, so its quote is the fee alone.
        monthlyQuoteMinor: monthlyQuoteMinor(p, {
          bundledAdBudgetMinor: p.suggestedAdBudgetMinor,
        }),
        reach:
          p.suggestedAdBudgetMinor > 0 ? estimateReach(p.suggestedAdBudgetMinor, p.currency) : null,
      });

      return { currency, plans: { offer: shape(offer), managed: shape(managed) } };
    },
  );

  app.get(
    "/pricing/estimate",
    {
      schema: {
        querystring: z.object({
          currency: z.string().default("USD"),
          adBudgetMinor: z.coerce.number().int().positive().max(100_000_000),
          marginMode: z.enum(["standard", "at_cost"]).default("standard"),
        }),
      },
    },
    async (req, reply) => {
      const q = req.query as { currency: string; adBudgetMinor: number; marginMode: "standard" | "at_cost" };
      if (!isCurrency(q.currency)) return reply.code(400).send({ error: "unsupported_currency" });

      // US: Keep it running ($20/month + $35 budget, $10 per ad), the plan the brand ad sells.
      // India: managed, the only plan there that buys media. Never the offer
      // line, which has no ad budget to estimate against.
      const plan = q.currency === "USD" ? planByKey("us-evergreen")! : planFor(q.currency, "managed");
      const newAd = q.currency === "USD" ? addOnFor("USD", "new_ad") : null;
      const monthlyTotal = monthlyQuoteMinor(plan, {
        marginMode: q.marginMode,
        bundledAdBudgetMinor: q.adBudgetMinor,
      });
      return {
        currency: q.currency,
        adBudgetMinor: q.adBudgetMinor,
        monthlyFeeMinor: effectiveMonthlyFeeMinor(plan, q.marginMode),
        monthlyTotalMinor: monthlyTotal,
        // Modelled, and the UI must say so. A hard promise about someone's
        // specific neighbourhood is a claim we cannot back — same honesty
        // constraint as MealMargin's dataset.
        reach: estimateReach(q.adBudgetMinor, q.currency),
        planKey: plan.key,
        // One-off price of each ad on Keep it running; null where ads are
        // included in the fee.
        newAdMinor: newAd ? newAd.priceMinor : null,
        display: {
          adBudget: formatMinor(q.adBudgetMinor, q.currency),
          monthlyFee: formatMinor(effectiveMonthlyFeeMinor(plan, q.marginMode), q.currency),
          monthlyTotal: formatMinor(monthlyTotal, q.currency),
          newAd: newAd ? formatMinor(newAd.priceMinor, q.currency) : null,
        },
      };
    },
  );

  // ---------------------------------------------------------------------
  // Everything below requires a login.
  // ---------------------------------------------------------------------
  app.register(async (secured) => {
    secured.addHook("onRequest", requireAuth);

    secured.get("/wallet", async (req, reply) => {
      // Live picture for the banners: never let a cache keep an old one.
      reply.header("cache-control", "no-store");
      const [user] = await db
        .select({ currencyCode: users.currencyCode })
        .from(users)
        .where(eq(users.id, req.userId!))
        .limit(1);

      const wallet = await ensureWallet(req.userId!, user.currencyCode as Currency);
      // The budget picture for the dashboard banners: live and
      // paused-for-funds campaigns the wallet pays for (platform billing).
      const running = await db
        .select({
          id: campaigns.id,
          name: campaigns.name,
          status: campaigns.status,
          dailyMinor: campaigns.dailyBudgetCents,
          pausedForFundsAt: campaigns.pausedForFundsAt,
          endsOn: campaigns.endsOn,
        })
        .from(campaigns)
        .innerJoin(adAccounts, eq(campaigns.adAccountId, adAccounts.id))
        .where(
          and(
            eq(campaigns.userId, req.userId!),
            eq(adAccounts.billingMode, "platform"),
            inArray(campaigns.status, ["live", "paused"]),
          ),
        );
      const live = running.filter((c) => c.status === "live");
      // A funds-paused ad whose run already ended can never restart (the
      // resume sweep skips it), so it must not hold the banner up for ever.
      const today = new Date().toISOString().slice(0, 10);
      const pausedForFunds = running.filter(
        (c) => c.status === "paused" && c.pausedForFundsAt && !(c.endsOn && c.endsOn < today),
      );
      const liveDailyMinor = live.reduce((sum, c) => sum + c.dailyMinor, 0);
      const { state, daysLeft } = budgetState({
        balanceMinor: wallet.balanceMinor,
        currency: wallet.currencyCode as Currency,
        liveDailyMinor,
        pausedForFunds: pausedForFunds.length,
      });
      return {
        balanceMinor: wallet.balanceMinor,
        currencyCode: wallet.currencyCode,
        display: formatMinor(wallet.balanceMinor, wallet.currencyCode as Currency),
        budget: {
          state,
          daysLeft,
          liveDailyMinor,
          liveCampaignIds: live.map((c) => c.id),
          pausedForFunds: pausedForFunds.map((c) => ({ id: c.id, name: c.name })),
        },
        entries: await listEntries(req.userId!),
      };
    });

    // ---------------------------------------------------------------------
    // Billing summary — the disclosure surface.
    //
    // Google's Third Party Policy requires a reseller to show clients their
    // ACTUAL ad costs, distinct from the reseller's own fee. That obligation
    // attaches to platform-funded accounts, where we pay Google and rebill:
    // a single blended figure does not satisfy it. Customer-funded advertisers
    // have no pass-through from us at all, so their summary carries no ad-spend
    // line — there isn't one to disclose.
    //
    // NOTE: AdVault has no invoice generation. This endpoint is the shape an
    // invoice would take, sourced from the ledger, and is what the dashboard
    // renders today.
    // ---------------------------------------------------------------------
    secured.get("/billing/summary", async (req) => {
      const [user] = await db
        .select({ currencyCode: users.currencyCode })
        .from(users)
        .where(eq(users.id, req.userId!))
        .limit(1);
      const currency = user.currencyCode as Currency;

      const accounts = await db
        .select({
          id: adAccounts.id,
          customerId: adAccounts.customerId,
          descriptiveName: adAccounts.descriptiveName,
          isManaged: adAccounts.isManaged,
          billingMode: adAccounts.billingMode,
          billingLinkStatus: adAccounts.billingLinkStatus,
        })
        .from(adAccounts)
        .where(and(eq(adAccounts.userId, req.userId!), eq(adAccounts.status, "active")));

      const anyPlatform = accounts.some((a) => a.billingMode === "platform");

      // Ledger totals by type. Only meaningful when something is platform
      // funded — a purely customer-funded advertiser never accrues spend rows.
      const totals = anyPlatform ? await sumEntriesByType(req.userId!) : {};
      const adSpendMinor = Math.abs(totals.spend ?? 0);
      // Soft split of the ONE wallet by ad platform (ledger_entries.platform,
      // migration 0060). Informational: the total above is unchanged.
      const byPlatformMinor = anyPlatform ? await sumSpendByPlatform(req.userId!) : { google: 0, meta: 0 };
      const feeMinor = Math.abs(totals.fee ?? 0);

      return {
        currencyCode: currency,
        accounts: accounts.map((a) => ({
          ...a,
          invoiceShape: invoiceShapeFor(a.billingMode),
        })),
        // Present only when we actually fronted money. Omitted rather than
        // zeroed for customer-funded advertisers, so the dashboard can tell
        // "nothing yet" apart from "not applicable".
        passThrough: anyPlatform
          ? {
              adSpendMinor,
              display: formatMinor(adSpendMinor, currency),
              note: "Ad spend AdVault paid Google on your behalf.",
              byPlatform: {
                google: { adSpendMinor: byPlatformMinor.google, display: formatMinor(byPlatformMinor.google, currency) },
                meta: { adSpendMinor: byPlatformMinor.meta, display: formatMinor(byPlatformMinor.meta, currency) },
              },
            }
          : null,
        fees: {
          feeMinor,
          display: formatMinor(feeMinor, currency),
          note: "AdVault's own charges.",
        },
      };
    });

    secured.post(
      "/wallet/topup",
      {
        schema: {
          body: z.object({
            amountMinor: z.number().int().positive().max(100_000_000),
            purpose: z.enum(["topup", "creation_fee"]).default("topup"),
            // Top-up started from a campaign page: checkout returns there.
            campaignId: z.string().uuid().optional(),
          }),
        },
      },
      async (req, reply) => {
        const body = req.body as { amountMinor: number; purpose: "topup" | "creation_fee"; campaignId?: string };
        const [user] = await db
          .select({ email: users.email, currencyCode: users.currencyCode })
          .from(users)
          .where(eq(users.id, req.userId!))
          .limit(1);

        const currency = user.currencyCode as Currency;
        // Ad budget top-ups have a floor ($35 / ₹2,000, the first preset in
        // lib/wallet/runway.ts). The UI enforced it alone until 2026-11-20, so
        // a hand-made request could buy a $1 "top-up" that runs a $5/day ad for
        // a few hours and pays Stripe's fixed fee on pocket change. Checked on
        // the REQUESTED amount, so test mode (which then charges 50 cents)
        // still has to ask for a real-sized top-up. Creation fees are exempt.
        if (body.purpose === "topup") {
          const minMinor = minTopupMinor(currency);
          if (body.amountMinor < minMinor) {
            return reply.code(400).send({
              error: "topup_below_minimum",
              minMinor,
              currencyCode: currency,
              detail: `The smallest top-up is ${formatMinor(minMinor, currency)}.`,
            });
          }
        }
        await assertAdvaultMayCharge(req.userId!); // India pilot: AdVault never charges an IN account
        const provider = providerFor(currency);
        // Back to the campaign page when the top-up started there (own campaign only).
        let returnTo = `${env.WEB_ORIGIN}/dashboard/wallet`;
        if (body.campaignId) {
          const [own] = await db
            .select({ id: campaigns.id })
            .from(campaigns)
            .where(and(eq(campaigns.id, body.campaignId), eq(campaigns.userId, req.userId!)))
            .limit(1);
          if (own) returnTo = `${env.WEB_ORIGIN}/dashboard/campaigns/${own.id}`;
        }
        // Test mode (admin testing as a customer, or a test customer): charge
        // and credit the $0.50 test price, never the amount asked for, so a
        // test top-up can't mint real ad budget it didn't pay for.
        const who = await billingIdentity(req.userId!);
        const testMode = who.testMode;
        const amountMinor = chargeMinor(body.amountMinor, testMode);

        // The payments row is written BEFORE the provider is called, so its id
        // can be carried in provider metadata and come back on the webhook.
        // That id is the only reliable link between a verified event and a
        // wallet — never the amount or the user, neither of which is unique.
        const [payment] = await db
          .insert(payments)
          .values({
            userId: req.userId!,
            provider: provider.name,
            amountMinor,
            currencyCode: currency,
            purpose: body.purpose,
            status: "created",
          })
          .returning();

        try {
          const session = await provider.createCheckout({
            paymentId: payment.id,
            amountMinor,
            currency,
            purpose: body.purpose,
            testMode,
            internal: who.internal,
            internalLabel: who.internalLabel,
            userEmail: user.email,
            returnUrl: returnTo,
          });

          await db
            .update(payments)
            .set({ providerRef: session.providerRef, updatedAt: new Date() })
            .where(eq(payments.id, payment.id));

          return reply.code(201).send({
            paymentId: payment.id,
            provider: provider.name,
            redirectUrl: session.redirectUrl,
            clientPayload: session.clientPayload,
          });
        } catch (err) {
          req.log.error({ err }, "checkout creation failed");
          await db
            .update(payments)
            .set({ status: "failed", updatedAt: new Date() })
            .where(eq(payments.id, payment.id));
          return reply.code(502).send({ error: "checkout_failed" });
        }
      },
    );

    // Admin-only manual credit. This is the ONLY way the manual provider can
    // ever move money — deliberately behind requireAdmin so that "no payment
    // provider configured" can never become "anyone can mint balance".
    secured.post(
      "/admin/wallet/credit",
      {
        onRequest: requireAdmin,
        schema: {
          body: z.object({
            userId: z.string().uuid(),
            amountMinor: z.number().int().positive(),
            reason: z.string().min(1).max(200),
          }),
        },
      },
      async (req) => {
        const body = req.body as { userId: string; amountMinor: number; reason: string };
        const [target] = await db
          .select({ currencyCode: users.currencyCode })
          .from(users)
          .where(eq(users.id, body.userId))
          .limit(1);

        const result = await applyEntry({
          userId: body.userId,
          currency: target.currencyCode as Currency,
          type: "adjustment",
          amountMinor: body.amountMinor,
          description: `Manual credit by admin: ${body.reason}`,
          externalRef: `admin:${Date.now()}:${body.userId}`,
        });
        return { balanceMinor: result.balanceMinor };
      },
    );
  });

  // ---------------------------------------------------------------------
  // Webhooks. Unauthenticated by necessity — the provider calls these, not a
  // logged-in user. The SIGNATURE is the authentication, which is why the raw
  // body is preserved: an HMAC over a re-serialised body never matches.
  // ---------------------------------------------------------------------
  app.post(
    "/webhooks/payments/:provider",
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
      // Verification failed: bad signature, stale timestamp, or unparseable.
      // 400 and nothing else — never log the body at info level, and never act
      // on it. An unverified "paid" event is free money.
      if (!event) {
        req.log.warn({ provider: name }, "rejected an unverified payment webhook");
        return reply.code(400).send({ error: "invalid_signature" });
      }

      const [payment] = await db
        .select()
        .from(payments)
        .where(eq(payments.id, event.paymentId))
        .limit(1);
      if (!payment) return reply.code(404).send({ error: "unknown_payment" });

      // Amount is taken from the PROVIDER's event, not our row — but a mismatch
      // means something is wrong enough to refuse rather than reconcile.
      if (event.amountMinor !== payment.amountMinor || event.currency !== payment.currencyCode) {
        req.log.error({ paymentId: payment.id }, "payment amount/currency mismatch");
        return reply.code(409).send({ error: "amount_mismatch" });
      }

      await db
        .update(payments)
        .set({
          status: event.status,
          providerRef: event.providerRef,
          providerPayload: event.raw as object,
          updatedAt: new Date(),
        })
        .where(eq(payments.id, payment.id));

      if (event.status !== "paid") return reply.code(200).send({ ok: true });

      try {
        await applyEntry({
          userId: payment.userId,
          currency: payment.currencyCode as Currency,
          type: payment.purpose === "topup" ? "topup" : "adjustment",
          amountMinor: payment.amountMinor,
          description:
            payment.purpose === "topup" ? "Ad balance top-up" : "Campaign creation fee payment",
          // Provider ref as the idempotency key. Both Razorpay and Stripe retry
          // webhooks by design; this is what stands between "the provider
          // retried" and "we credited them twice".
          externalRef: `${provider.name}:${event.providerRef}`,
        });
      } catch (err) {
        if (err instanceof DuplicateLedgerEntry) {
          // Already applied. 200 so the provider stops retrying.
          return reply.code(200).send({ ok: true, duplicate: true });
        }
        throw err;
      }

      // Referral program (lib/referrals): a creation fee is our revenue; a
      // top-up is ad budget that goes to Google and never earns commission.
      if (payment.purpose === "creation_fee" && provider.name === "stripe") {
        await recordCommissionSafely(
          db,
          {
            customerUserId: payment.userId,
            app: "advault",
            sourceKind: "payment",
            sourceId: payment.id,
            ...stripeEventFacts(event.raw),
            currency: payment.currencyCode,
            grossMinor: payment.amountMinor,
            revenueMinor: payment.amountMinor,
          },
          (m) => req.log.info(m),
        );
      }

      // Ambassador program (lib/ambassador): a paid campaign creation fee makes a
      // referred user "paying". Top-ups are ad budget, not the key action.
      if (payment.purpose === "creation_fee" && payment.amountMinor > 0 && !stripeEventFacts(event.raw).testMode) {
        await recordAmbassadorPayment(
          db,
          { userId: payment.userId, sourceKind: "creation_fee", sourceId: payment.id, stripeRefs: stripeEventFacts(event.raw).stripeRefs },
          (m) => req.log.info(m),
        );
      }

      // Money is back: undo any freeze on their Mercury card. Never throws.
      if (payment.purpose === "topup") {
        await unfreezeCardsForUser(payment.userId).catch((err) =>
          req.log.error({ err }, "card unfreeze after top-up failed"),
        );
        // And restart what the empty wallet paused (lib/billing/resume.ts).
        // Not awaited: it calls Google, and the provider wants its 200 fast.
        // Never throws; the hourly spend sync retries a failed resume.
        // The plan follows the running ad (lib/planBilling): restart it
        // off-session if it ran out while paused, then un-stop it after.
        void resumeAfterTopUp(payment.userId);
        // More budget, more days: re-pick a spread ad's days (lib/schedule/respread.ts).
        void respreadForUser(payment.userId);
      }

      return reply.code(200).send({ ok: true });
    },
  );
}
