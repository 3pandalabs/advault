import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/plugin.js";
import { requireAdminOrAnalyticsToken } from "../auth/adminAccess.js";
import type { Db } from "../lib/sharedAccount/index.js";
import { REFERRAL_PROGRAM, REFERRAL_COOKIE_DAYS } from "../lib/referrals/config.js";
import {
  markPaid,
  partnerCodeExists,
  partnerSummary,
  payoutsForMonth,
  recordClick,
  recordCommissionSafely,
  reverseCommission,
  setPayoutEmail,
} from "../lib/referrals/index.js";
import { csvField, payoutEmailProblem } from "../lib/referrals/policy.js";
import { createIpLimiter } from "../lib/siteVisits/policy.js";
import { bearerOk } from "./sitevaultAuth.js";
import { SITEVAULT_URL } from "../lib/sitevault/index.js";

// Referral program (2026-11-28, lib/referrals, migration 0052).
//
//   GET  /referrals/program                 PUBLIC: rate, months, hold, minimum (from config.ts)
//   POST /referrals/click                   PUBLIC: count one ?ref= landing (counts only, no IP stored)
//   GET  /referrals/me                      the signed-in partner's code, links and dashboard numbers
//   PUT  /referrals/me/payout-email         PayPal or Wise email ("" clears it)
//   GET  /admin/referrals/payouts?month=    payable per partner (admin session or ADMIN_ANALYTICS_TOKEN)
//   GET  /admin/referrals/code-exists?code= {exists} (admin session or ADMIN_ANALYTICS_TOKEN)
//   GET  /admin/referrals/payouts.csv?month=
//   POST /admin/referrals/mark-paid         {partnerUserId, month, payoutRef?}
//   POST /admin/referrals/commissions/:id/reverse {reason}
//   POST /internal/sitevault/referral-payments  SiteVault's paid Stripe events (bearer SITEVAULT_INTERNAL_TOKEN)

// Share links point at the public web hosts, from env like every other absolute
// link the API builds (WEB_ORIGIN, SITEVAULT_URL), so no hostname is baked in.
const ADVAULT_ORIGIN = (process.env.WEB_ORIGIN ?? "https://advault.3pandalabs.com").replace(/\/$/, "");
const SITEVAULT_ORIGIN = SITEVAULT_URL;
const month = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });

export function programView() {
  return {
    ratePercent: REFERRAL_PROGRAM.rateBps / 100,
    months: REFERRAL_PROGRAM.months,
    holdDays: REFERRAL_PROGRAM.holdDays,
    minPayoutMinor: REFERRAL_PROGRAM.minPayoutMinor,
    cookieDays: REFERRAL_COOKIE_DAYS,
    currency: REFERRAL_PROGRAM.currency,
  };
}

export async function referralRoutes(app: FastifyInstance, opts: { db: Db }) {
  const { db } = opts;
  const allowClick = createIpLimiter(60);

  app.get("/referrals/program", async () => programView());

  // A beacon: always 204, so it never reveals which codes exist. The IP is
  // only an in-memory rate-limit key (lib/siteVisits/policy), never stored.
  app.post(
    "/referrals/click",
    { schema: { body: z.object({ code: z.string().max(40), app: z.enum(["advault", "sitevault"]).default("advault") }) } },
    async (req, reply) => {
      const { code, app: from } = req.body as { code: string; app: "advault" | "sitevault" };
      if (allowClick(req.ip)) {
        await recordClick(db, code, from).catch((err) => req.log.warn({ err }, "referral_click_failed"));
      }
      return reply.code(204).send();
    },
  );

  app.get("/referrals/me", { onRequest: requireAuth }, async (req) => {
    const s = await partnerSummary(db, req.userId!);
    return {
      ...s,
      links: {
        advault: `${ADVAULT_ORIGIN}/?ref=${s.code}`,
        sitevault: `${SITEVAULT_ORIGIN}/?ref=${s.code}`,
      },
      program: programView(),
    };
  });

  app.put(
    "/referrals/me/payout-email",
    { onRequest: requireAuth, schema: { body: z.object({ payoutEmail: z.string().max(254) }) } },
    async (req, reply) => {
      const raw = (req.body as { payoutEmail: string }).payoutEmail;
      const problem = payoutEmailProblem(raw);
      if (problem) return reply.code(400).send({ error: "invalid_payout_email", detail: problem });
      const v = raw.trim().toLowerCase();
      await setPayoutEmail(db, req.userId!, v || null);
      return { payoutEmail: v || null };
    },
  );

  // Boolean-only existence check for the admin site (partner codes only; the
  // ambassador columns from PR #238 are not on main yet).
  app.get("/admin/referrals/code-exists", { onRequest: requireAdminOrAnalyticsToken }, async (req, reply) => {
    const raw = (req.query as { code?: unknown }).code;
    const code = typeof raw === "string" ? raw.trim().toUpperCase() : "";
    if (!/^[A-Z0-9]{4,20}$/.test(code)) return reply.code(400).send({ error: "invalid_code" });
    return { exists: await partnerCodeExists(db, code) };
  });

  app.get(
    "/admin/referrals/payouts",
    { onRequest: requireAdminOrAnalyticsToken, schema: { querystring: month } },
    async (req, reply) => {
      const m = (req.query as { month: string }).month;
      const list = await payoutsForMonth(db, m);
      if (!list) return reply.code(400).send({ error: "invalid_month" });
      return {
        month: m,
        program: programView(),
        w9ThresholdMinor: REFERRAL_PROGRAM.w9ThresholdMinor,
        partners: list,
        totalMinor: list.filter((p) => p.meetsMinimum).reduce((n, p) => n + p.totalMinor, 0),
      };
    },
  );

  app.get(
    "/admin/referrals/payouts.csv",
    { onRequest: requireAdminOrAnalyticsToken, schema: { querystring: month } },
    async (req, reply) => {
      const m = (req.query as { month: string }).month;
      const list = await payoutsForMonth(db, m);
      if (!list) return reply.code(400).send({ error: "invalid_month" });
      const head = ["month", "partner_email", "code", "payout_email", "commissions", "amount_usd", "meets_minimum", "paid_this_year_usd", "w9_needed", "partner_user_id"];
      const lines = [head.join(",")].concat(
        list.map((p) =>
          [m, p.partnerEmail, p.code, p.payoutEmail ?? "", p.commissions, (p.totalMinor / 100).toFixed(2), p.meetsMinimum, (p.paidThisYearMinor / 100).toFixed(2), p.needsW9, p.partnerUserId]
            .map(csvField)
            .join(","),
        ),
      );
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition", `attachment; filename="referral-payouts-${m}.csv"`)
        .send(lines.join("\n") + "\n");
    },
  );

  app.post(
    "/admin/referrals/mark-paid",
    {
      onRequest: requireAdminOrAnalyticsToken,
      schema: {
        body: month.extend({ partnerUserId: z.string().uuid(), payoutRef: z.string().max(120).optional() }),
      },
    },
    async (req, reply) => {
      const b = req.body as { month: string; partnerUserId: string; payoutRef?: string };
      const r = await markPaid(db, b);
      if (!r) return reply.code(400).send({ error: "invalid_month" });
      req.log.info({ partnerUserId: b.partnerUserId, commissions: r.commissions }, "referral payout marked paid");
      return r;
    },
  );

  app.post(
    "/admin/referrals/commissions/:id/reverse",
    {
      onRequest: requireAdminOrAnalyticsToken,
      schema: { params: z.object({ id: z.string().uuid() }), body: z.object({ reason: z.string().min(1).max(200) }) },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const ok = await reverseCommission(db, id, (req.body as { reason: string }).reason);
      if (!ok) return reply.code(409).send({ error: "not_reversible" });
      return { ok: true };
    },
  );
}

// SiteVault's own Stripe webhook forwards each PAID SiteVault payment here
// (its Worker has no database of commissions). Everything SiteVault sells is
// our revenue (no ad budget passes through), so revenue = amount paid.
// Idempotent on the Stripe event id, like every commission.
export async function sitevaultReferralRoutes(app: FastifyInstance, opts: { db: Db }) {
  const { db } = opts;
  app.addHook("onRequest", async (req, reply) => {
    if (!bearerOk(req.headers.authorization)) return reply.code(401).send({ ok: false, error: "unauthorized" });
  });
  app.post(
    "/internal/sitevault/referral-payments",
    {
      schema: {
        body: z.object({
          userId: z.string().uuid(),
          stripeEventId: z.string().min(3).max(100),
          sourceId: z.string().min(3).max(100),
          amountMinor: z.number().int().min(0).max(10_000_000),
          currency: z.string().length(3),
          stripeRefs: z.array(z.string().max(100)).max(10).default([]),
          paidAt: z.string().datetime({ offset: true }).optional(),
          testMode: z.boolean().optional(),
        }),
      },
    },
    async (req) => {
      const b = req.body as {
        userId: string;
        stripeEventId: string;
        sourceId: string;
        amountMinor: number;
        currency: string;
        stripeRefs: string[];
        paidAt?: string;
        testMode?: boolean;
      };
      await recordCommissionSafely(
        db,
        {
          customerUserId: b.userId,
          app: "sitevault",
          sourceKind: "sitevault",
          sourceId: b.sourceId,
          stripeEventId: b.stripeEventId,
          stripeRefs: b.stripeRefs,
          currency: b.currency.toUpperCase(),
          grossMinor: b.amountMinor,
          revenueMinor: b.amountMinor,
          paidAt: b.paidAt ? new Date(b.paidAt) : undefined,
          testMode: b.testMode,
        },
        (m) => req.log.info(m),
      );
      return { ok: true };
    },
  );
}
