import { assertAdvaultMayCharge } from "../lib/india/chargeGuard.js";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAdmin, requireAuth } from "../auth/plugin.js";
import { db } from "../db/index.js";
import { recordCommissionSafely } from "../lib/referrals/index.js";
import { recordPaymentSafely as recordAmbassadorPayment } from "../lib/ambassador/index.js";
import { netRevenueMinor } from "../lib/referrals/policy.js";
import { isRenewalInvoice, stripeEventFacts } from "../lib/referrals/stripeEvent.js";
import { campaigns, subscriptionInvoices, subscriptions, users } from "../db/schema.js";
import { env } from "../env.js";
import {
  AlreadySubscribed,
  cancelSubscription,
  createSubscription,
  liveSubscriptionFor,
  markInvoiceFailed,
  markInvoicePaid,
  NoSuchPlan,
  resolveInvoiceForPayment,
} from "../lib/subscriptions/index.js";
import { entitlesToService, invoiceChargeMinor, type SubscriptionStatus } from "../lib/subscriptions/policy.js";
import { afterPlanBudgetCredit } from "../lib/planBilling/resume.js";
import {
  subscriptionProviderByName,
  subscriptionProviderFor,
} from "../lib/subscriptions/providers/index.js";
import { billingIdentity } from "../lib/testMode/index.js";
import { stripeExpireSession } from "../lib/subscriptions/providers/stripe.js";
import {
  changeMonthlyAdBudget,
  firstMonthAvailable,
  hasRunningAd,
  planChoiceFor,
  planTermsFor,
  setPlanChoice,
  syncPlanBillingForUser,
} from "../lib/planBilling/index.js";
import { PLAN_FOLLOWS_RUNNING_LINE } from "../lib/planBilling/policy.js";
import {
  chargeMinor,
  estimateReach,
  formatMinor,
  isCurrency,
  monthlyAdBudgetProblem,
  planByKey,
  PLANS,
  type Currency,
} from "../lib/pricing/index.js";

/** Customer-facing words for a refused monthly ad budget. */
function budgetProblemDetail(error: string, minMinor: number, currency: Currency): string {
  if (error === "budget_below_minimum") return `The smallest monthly ad budget is ${formatMinor(minMinor, currency)}.`;
  if (error === "budget_not_whole_dollars") return "Choose a whole-dollar monthly ad budget.";
  if (error === "budget_too_large") return "That monthly ad budget is larger than we accept online. Contact us.";
  return "This plan has no monthly ad budget.";
}

export async function subscriptionRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------------
  // Public: the price card.
  //
  // Unauthenticated because it is the top of the funnel. It exposes the plan
  // list and modelled reach arithmetic, no user data.
  // ---------------------------------------------------------------------
  app.get(
    "/plans",
    { schema: { querystring: z.object({ currency: z.string().default("USD") }) } },
    async (req, reply) => {
      const { currency } = req.query as { currency: string };
      if (!isCurrency(currency)) return reply.code(400).send({ error: "unsupported_currency" });

      // Public, but a signed-in admin testing as a customer sees the $0.50
      // test fee they will actually be charged (lib/testMode).
      const testMode = req.userId ? (await billingIdentity(req.userId)).testMode : false;
      const plans = Object.values(PLANS)
        .filter((p) => p.currency === currency)
        .map((plan) => ({ ...plan, monthlyFeeMinor: chargeMinor(plan.monthlyFeeMinor, testMode) }))
        .map((p) => ({
          key: p.key,
          line: p.line,
          label: p.label,
          blurb: p.blurb,
          currency: p.currency,
          monthlyFeeMinor: p.monthlyFeeMinor,
          includedCreativesPerMonth: p.includedCreativesPerMonth,
          suggestedAdBudgetMinor: p.suggestedAdBudgetMinor,
          minDailyBudgetMinor: p.minDailyBudgetMinor,
          display: {
            monthlyFee: formatMinor(p.monthlyFeeMinor, p.currency),
            // Platform-billed managed advertisers are quoted one all-in number
            // rather than a fee plus a budget. A ₹1,499 fee shown next to
            // ₹2,000 of spend invites the 75%-fee-ratio arithmetic that no
            // agency comparison survives.
            allIn:
              p.line !== "offer"
                ? formatMinor(p.monthlyFeeMinor + p.suggestedAdBudgetMinor, p.currency)
                : formatMinor(p.monthlyFeeMinor, p.currency),
          },
          reach:
            p.suggestedAdBudgetMinor > 0
              ? estimateReach(p.suggestedAdBudgetMinor, p.currency)
              : null,
        }));

      return { currency, plans, testMode };
    },
  );

  // ---------------------------------------------------------------------
  // Authenticated subscription management.
  // ---------------------------------------------------------------------
  app.register(async (secured) => {
    secured.addHook("onRequest", requireAuth);

    secured.get("/subscription", async (req) => {
      const sub = await liveSubscriptionFor(req.userId!);
      // The plan follows the running ad (lib/planBilling): the page explains
      // which state it is in rather than offering a cancel button.
      const plan = {
        firstMonthAvailable: await firstMonthAvailable(req.userId!),
        adRunning: await hasRunningAd(req.userId!),
        // "Keep it running" or "Just this once" (0041).
        choice: await planChoiceFor(req.userId!),
      };
      if (!sub) return { subscription: null, entitled: false, plan };

      const invoices = await db
        .select({
          id: subscriptionInvoices.id,
          amountMinor: subscriptionInvoices.amountMinor,
          currencyCode: subscriptionInvoices.currencyCode,
          periodStart: subscriptionInvoices.periodStart,
          periodEnd: subscriptionInvoices.periodEnd,
          status: subscriptionInvoices.status,
          paidAt: subscriptionInvoices.paidAt,
        })
        .from(subscriptionInvoices)
        .where(eq(subscriptionInvoices.subscriptionId, sub.id))
        .orderBy(desc(subscriptionInvoices.periodStart))
        .limit(24);

      return {
        subscription: {
          id: sub.id,
          planKey: sub.planKey,
          line: sub.line,
          status: sub.status,
          amountMinor: sub.amountMinor,
          // "From $55 a month" (0041): the chosen monthly ad budget, charged
          // with each paid month and added to the wallet; change it with PUT
          // /subscription/ad-budget. 0 = none (customer-billed, other lines).
          // Test mode stores the 50-cent test charge here.
          budgetRechargeMinor: sub.budgetRechargeMinor,
          currencyCode: sub.currencyCode,
          display: formatMinor(sub.amountMinor, sub.currencyCode as Currency),
          currentPeriodStart: sub.currentPeriodStart,
          currentPeriodEnd: sub.currentPeriodEnd,
          cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
          // past_due is deliberately still entitled — that is what the grace
          // window is. The UI shows a warning, not a lockout.
          pastDue: sub.status === "past_due",
          // The included first month (0038): nothing charged until this date.
          // Only while it lasts.
          includedUntil:
            sub.firstMonthIncluded && sub.includedUntil && sub.includedUntil.getTime() > Date.now() ? sub.includedUntil : null,
        },
        entitled: entitlesToService(sub.status as SubscriptionStatus),
        invoices,
        plan,
      };
    });

    secured.post(
      "/subscription",
      {
        schema: {
          body: z.object({
            planKey: z.string().min(1).max(40),
            // Started from a campaign's Launch / Resume: come back there.
            campaignId: z.string().uuid().optional(),
            // "From $55 a month": the monthly ad budget the customer chose in
            // the wizard (whole dollars, at least $35). Default: the minimum.
            adBudgetMinor: z.number().int().positive().optional(),
          }),
        },
      },
      async (req, reply) => {
        const { planKey, campaignId, adBudgetMinor } = req.body as { planKey: string; campaignId?: string; adBudgetMinor?: number };
        const plan = planByKey(planKey);
        if (!plan) return reply.code(400).send({ error: "no_such_plan" });
        if (adBudgetMinor != null && plan.line === PLAN_FOLLOWS_RUNNING_LINE) {
          const problem = monthlyAdBudgetProblem(adBudgetMinor, plan.currency);
          if (problem) return reply.code(400).send({ ...problem, detail: budgetProblemDetail(problem.error, problem.minMinor, plan.currency) });
        }

        const [user] = await db
          .select({ email: users.email, currencyCode: users.currencyCode })
          .from(users)
          .where(eq(users.id, req.userId!))
          .limit(1);

        // The plan's currency must match the user's market. Subscribing a US
        // user to an INR plan would create a mandate their bank cannot honour
        // and a Google child account in the wrong, immutable currency.
        if (user.currencyCode !== plan.currency) {
          return reply.code(400).send({ error: "currency_mismatch" });
        }

        // at_cost is a 0%-margin growth mode. It gets no subscription row at
        // all rather than a zero-amount one, so counting rows answers "how many
        // people pay us" without a filter someone will forget.
        // Admin "Test as customer" is billed as standard, at the test price.
        const who = await billingIdentity(req.userId!);
        // "From $55 a month" (planTerms): $20 + the chosen monthly ad budget,
        // the same terms for everyone.
        const terms = await planTermsFor(req.userId!, plan, who, adBudgetMinor);
        const amountMinor = terms.feeMinor;
        if (who.marginMode === "at_cost") {
          return reply.code(409).send({ error: "at_cost_account", message: "No fee is charged on this account." });
        }

        await assertAdvaultMayCharge(req.userId!); // India pilot: AdVault never charges an IN account
        const provider = subscriptionProviderFor(plan.currency, plan.line);

        let returnUrl = `${env.WEB_ORIGIN}/dashboard/subscription`;
        if (campaignId) {
          const [own] = await db
            .select({ id: campaigns.id })
            .from(campaigns)
            .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, req.userId!)))
            .limit(1);
          if (!own) return reply.code(404).send({ error: "not_found" });
          returnUrl = `${env.WEB_ORIGIN}/dashboard/campaigns/${campaignId}`;
        }

        // The plan's first month is included once per account (0038,
        // lib/planBilling): $0 today (a Stripe trial), card saved, first $20 + $35
        // a month later and only if an ad is still running then.
        const firstMonthIncluded =
          plan.line === PLAN_FOLLOWS_RUNNING_LINE && (await firstMonthAvailable(req.userId!));

        let created;
        try {
          created = await createSubscription({
            userId: req.userId!,
            planKey: plan.key,
            provider: provider.name,
            amountMinor,
            firstMonthIncluded,
            budgetRechargeMinor: terms.budgetRechargeMinor,
            // An abandoned checkout no longer blocks the customer for ever.
            replacePending: true,
          });
        } catch (err) {
          if (err instanceof AlreadySubscribed) {
            return reply.code(409).send({ error: "already_subscribed" });
          }
          if (err instanceof NoSuchPlan) return reply.code(400).send({ error: "no_such_plan" });
          throw err;
        }

        // The replaced checkout must not be completable any more.
        if (created.replaced?.provider === "stripe" && created.replaced.providerRef?.startsWith("cs_")) {
          await stripeExpireSession(created.replaced.providerRef).catch((err) =>
            req.log.warn({ err }, "could not expire a replaced plan checkout"),
          );
        }

        try {
          const checkout = await provider.createCheckout({
            subscriptionId: created.subscription.id,
            invoiceId: created.invoice.id,
            planKey: plan.key,
            amountMinor,
            currency: plan.currency,
            userEmail: user.email,
            testMode: who.testMode,
            internal: who.internal,
            internalLabel: who.internalLabel,
            returnUrl,
            trialEnd: firstMonthIncluded ? created.subscription.includedUntil : null,
            budgetMinor: terms.budgetRechargeMinor,
          });

          await db
            .update(subscriptions)
            .set({ providerRef: checkout.providerRef, updatedAt: new Date() })
            .where(eq(subscriptions.id, created.subscription.id));

          // Choosing the plan is choosing "Keep it running".
          if (plan.line === PLAN_FOLLOWS_RUNNING_LINE) {
            await db.update(users).set({ planChoice: "monthly" }).where(eq(users.id, req.userId!));
          }

          return reply.code(201).send({
            subscriptionId: created.subscription.id,
            invoiceId: created.invoice.id,
            firstMonthIncluded,
            amountMinor,
            budgetRechargeMinor: terms.budgetRechargeMinor,
            // For "Renews at $X/month from <date>. Cancel anytime in one click."
            // (today's charge is $0 with the included month, else the first month).
            chargedTodayMinor: firstMonthIncluded ? 0 : amountMinor + terms.budgetRechargeMinor,
            renewalMinor: amountMinor + terms.budgetRechargeMinor,
            renewsOn: firstMonthIncluded ? created.subscription.includedUntil : created.subscription.currentPeriodEnd,
            provider: provider.name,
            redirectUrl: checkout.redirectUrl,
            clientPayload: checkout.clientPayload,
          });
        } catch (err) {
          req.log.error({ err }, "subscription checkout creation failed");
          // Roll the subscription out of the live set, or the partial unique
          // index blocks the customer from ever retrying.
          await db
            .update(subscriptions)
            .set({ status: "canceled", canceledAt: new Date(), updatedAt: new Date() })
            .where(eq(subscriptions.id, created.subscription.id));
          return reply.code(502).send({ error: "checkout_failed" });
        }
      },
    );

    secured.post(
      "/subscription/cancel",
      { schema: { body: z.object({ immediate: z.boolean().default(false) }) } },
      async (req, reply) => {
        const { immediate } = req.body as { immediate: boolean };
        const sub = await liveSubscriptionFor(req.userId!);
        if (!sub) return reply.code(404).send({ error: "no_subscription" });
        // The plan follows the running ad: it stops by itself when no ad
        // runs, and the sync would undo a cancel while one does. Pausing the
        // ad is how a customer stops paying.
        if (sub.line === PLAN_FOLLOWS_RUNNING_LINE && (await hasRunningAd(req.userId!))) {
          return reply.code(409).send({
            error: "plan_follows_ads",
            detail: "Your plan stops by itself when no ad is running. Pause your ad to stop paying.",
          });
        }

        const updated = await cancelSubscription({ subscriptionId: sub.id, immediate });
        return {
          status: updated?.status,
          cancelAtPeriodEnd: updated?.cancelAtPeriodEnd,
          servesUntil: updated?.currentPeriodEnd,
        };
      },
    );

    // "Keep it running" vs "Just this once" / "Stop renewing" (0041). 'once'
    // stops a live plan at the end of its paid period (cancel_at_period_end;
    // the ad keeps running on its budget until it runs out) and the plan sync
    // never restarts it. 'monthly' takes a stop back while an ad runs, or
    // answers checkoutRequired (POST /subscription; charged from day one once
    // the included month is used).
    secured.put(
      "/subscription/choice",
      { schema: { body: z.object({ choice: z.enum(["monthly", "once"]) }) } },
      async (req) => {
        const { choice } = req.body as { choice: "monthly" | "once" };
        return setPlanChoice(req.userId!, choice);
      },
    );

    // "From $55 a month": change the monthly ad budget, from the next invoice.
    // No proration (Stripe quantity, proration_behavior=none). 400 below $35
    // or not whole dollars; 409 with no live plan with a monthly budget
    // (customer-billed accounts, other lines) or while checkout is settling.
    secured.put(
      "/subscription/ad-budget",
      { schema: { body: z.object({ amountMinor: z.number().int().positive() }) } },
      async (req, reply) => {
        const { amountMinor } = req.body as { amountMinor: number };
        const r = await changeMonthlyAdBudget(req.userId!, amountMinor);
        if (r.ok) return r;
        if (r.error === "no_subscription") return reply.code(404).send({ error: r.error });
        if (r.error === "budget_below_minimum" || r.error === "budget_not_whole_dollars" || r.error === "budget_too_large") {
          const [u] = await db.select({ currencyCode: users.currencyCode }).from(users).where(eq(users.id, req.userId!)).limit(1);
          const currency = (u?.currencyCode ?? "USD") as Currency;
          return reply.code(400).send({ error: r.error, minMinor: r.minMinor, detail: budgetProblemDetail(r.error, r.minMinor ?? 0, currency) });
        }
        if (r.error === "stripe_error") return reply.code(502).send({ error: r.error, detail: "We could not change it just now. Try again in a minute." });
        return reply.code(409).send({ error: r.error });
      },
    );

    // Admin-only. The ONLY way a manual-provider subscription can become paid —
    // same shape and same reasoning as the manual wallet credit: an operator
    // action with an audit trail, never an anonymous one.
    secured.post(
      "/admin/subscription/invoices/:invoiceId/mark-paid",
      {
        onRequest: requireAdmin,
        schema: { params: z.object({ invoiceId: z.string().uuid() }) },
      },
      async (req) => {
        const { invoiceId } = req.params as { invoiceId: string };
        const result = await markInvoicePaid({
          invoiceId,
          externalRef: `manual:${invoiceId}`,
          providerPayload: { markedBy: req.userId, at: new Date().toISOString() },
        });
        return { ok: true, ...result };
      },
    );
  });

  // ---------------------------------------------------------------------
  // Webhooks. Unauthenticated by necessity; the signature IS the auth.
  // ---------------------------------------------------------------------
  app.post(
    "/webhooks/subscriptions/:provider",
    {
      schema: { params: z.object({ provider: z.enum(["razorpay", "stripe", "paddle"]) }) },
      config: { rawBody: true },
    },
    async (req, reply) => {
      const { provider: name } = req.params as { provider: string };
      const provider = subscriptionProviderByName(name);
      if (!provider) return reply.code(404).send({ error: "unknown_provider" });

      const raw = (req as { rawBody?: string }).rawBody;
      if (!raw) return reply.code(400).send({ error: "missing_raw_body" });

      const event = provider.verifyWebhook(raw, req.headers as Record<string, string | undefined>);
      if (!event) {
        req.log.warn({ provider: name }, "rejected an unverified subscription webhook");
        return reply.code(400).send({ error: "invalid_signature" });
      }

      switch (event.kind) {
        case "ignored":
          return reply.code(200).send({ ok: true, ignored: true });

        case "paid": {
          const externalRef = `${provider.name}:${event.externalRef}`;
          // The metadata id identifies the SUBSCRIPTION, not necessarily the
          // invoice being paid — see resolveInvoiceForPayment for why month two
          // would otherwise be dismissed as a duplicate of month one.
          const resolved = await resolveInvoiceForPayment({
            hintInvoiceId: event.invoiceId,
            externalRef,
            firstPayment: event.firstPayment,
          });
          if (!resolved) return reply.code(404).send({ error: "unknown_invoice" });
          if (resolved.alreadyApplied) {
            // The other copy of the first payment may be the one carrying the
            // Stripe subscription id (0038): keep it either way.
            if (event.providerSubscriptionRef) {
              const [inv] = await db
                .select({ subscriptionId: subscriptionInvoices.subscriptionId })
                .from(subscriptionInvoices)
                .where(eq(subscriptionInvoices.id, resolved.invoiceId))
                .limit(1);
              if (inv) {
                await db
                  .update(subscriptions)
                  .set({
                    providerSubscriptionRef: event.providerSubscriptionRef,
                    ...(event.providerCustomerRef ? { providerCustomerRef: event.providerCustomerRef } : {}),
                  })
                  .where(and(eq(subscriptions.id, inv.subscriptionId), isNull(subscriptions.providerSubscriptionRef)));
              }
            }
            return reply.code(200).send({ ok: true, alreadyApplied: true });
          }

          const [invoice] = await db
            .select()
            .from(subscriptionInvoices)
            .where(eq(subscriptionInvoices.id, resolved.invoiceId))
            .limit(1);
          if (!invoice) return reply.code(404).send({ error: "unknown_invoice" });

          // "From $55 a month": the ad budget this provider invoice actually
          // charged (its own budget line) is what gets credited. A budget
          // changed after we opened this invoice reaches Stripe's next
          // invoice, so take the line's amount; the fee is still checked.
          if (event.budgetMinor != null && event.budgetMinor !== invoice.budgetMinor && invoice.status === "pending") {
            await db
              .update(subscriptionInvoices)
              .set({ budgetMinor: event.budgetMinor })
              .where(and(eq(subscriptionInvoices.id, invoice.id), eq(subscriptionInvoices.status, "pending")));
            invoice.budgetMinor = event.budgetMinor;
          }

          // Amount comes from the provider's event, but a mismatch against what
          // we opened the invoice for means something is wrong enough to refuse
          // rather than reconcile — a price drift between our plan table and
          // the provider's price object surfaces exactly here.
          // "$55 a month": the provider collects the fee AND the invoice's
          // monthly ad budget (0041) in one charge.
          if (
            event.amountMinor !== invoiceChargeMinor(invoice) ||
            event.currency !== invoice.currencyCode
          ) {
            req.log.error(
              { invoiceId: invoice.id, expected: invoiceChargeMinor(invoice), got: event.amountMinor },
              "subscription amount mismatch",
            );
            return reply.code(409).send({ error: "amount_mismatch" });
          }

          const result = await markInvoicePaid({
            invoiceId: invoice.id,
            externalRef,
            providerPayload: event.raw,
            providerSubscriptionRef: event.providerSubscriptionRef,
            providerCustomerRef: event.providerCustomerRef,
          });
          // A plan paid for with no ad running stops at the end of this
          // period (lib/planBilling). Not awaited: Stripe wants its 200.
          void syncPlanBillingForUser(invoice.userId);
          // The month's ad budget landed in the wallet: like a top-up, undo a
          // card freeze and switch back on what the empty budget paused.
          if (result.budgetCreditedMinor > 0) void afterPlanBudgetCredit(invoice.userId);
          // Referral program (lib/referrals): commission on the PLAN FEE only.
          // The invoice's monthly ad budget passes through to Google, so it is
          // gross but never revenue. Never throws.
          if (!result.alreadyApplied && provider.name === "stripe") {
            await recordCommissionSafely(
              db,
              {
                customerUserId: invoice.userId,
                app: "advault",
                sourceKind: "invoice",
                sourceId: invoice.id,
                ...stripeEventFacts(event.raw),
                currency: invoice.currencyCode,
                grossMinor: invoiceChargeMinor(invoice),
                revenueMinor: netRevenueMinor(invoiceChargeMinor(invoice), invoice.budgetMinor ?? 0),
              },
              (m) => req.log.info(m),
            );
          }
          // Ambassador program (lib/ambassador): a real plan payment makes a referred user "paying".
          if (!result.alreadyApplied && invoiceChargeMinor(invoice) > 0 && !stripeEventFacts(event.raw).testMode) {
            await recordAmbassadorPayment(
              db,
              { userId: invoice.userId, sourceKind: "invoice", sourceId: invoice.id, stripeRefs: stripeEventFacts(event.raw).stripeRefs, renewal: isRenewalInvoice(event.raw) },
              (m) => req.log.info(m),
            );
          }
          return reply.code(200).send({ ok: true, ...result });
        }

        case "failed": {
          const outcome = await markInvoiceFailed({
            invoiceId: event.invoiceId,
            reason: event.reason,
          });
          return reply.code(200).send({ ok: true, ...outcome });
        }

        case "canceled": {
          const [sub] = await db
            .select()
            .from(subscriptions)
            .where(
              and(
                eq(subscriptions.id, event.subscriptionId),
                eq(subscriptions.provider, provider.name),
              ),
            )
            .limit(1);
          if (!sub) return reply.code(404).send({ error: "unknown_subscription" });

          // The provider has already stopped collecting, so there is nothing
          // left to serve out — this one is immediate, unlike a customer-
          // initiated cancel.
          await cancelSubscription({ subscriptionId: sub.id, immediate: true });
          return reply.code(200).send({ ok: true });
        }
      }
    },
  );
}
