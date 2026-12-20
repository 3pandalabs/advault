import { and, desc, eq, isNull, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/plugin.js";
import { db } from "../db/index.js";
import { campaigns, metaAdAccounts, users } from "../db/schema.js";
import { MetaLaunchError, draftMeta, goLiveMeta, pauseMeta, validateMeta } from "../lib/metaAds/launchMeta.js";
import { accountUsage, listPool, loadAccount } from "../lib/metaAds/accounts.js";
import { decideMetaApproval, requestMetaApproval } from "../lib/metaAds/approvals.js";
import { isMetaAdsEnabled, metaAdsMode, metaGate } from "../lib/metaAds/env.js";
import { metaCampaignMetrics } from "../lib/metaAds/metrics.js";
import { defaultAccountCapCents, metaCallerDecision } from "../lib/metaAds/policy.js";
import { metaDisplay } from "../lib/metaAds/status.js";

// Meta (Facebook + Instagram) ads for INTERNAL products (admins, and internal
// accounts only while META_ADS_MODE=internal). Ordinary customer accounts are
// refused on every route here (metaCallerDecision), whatever the mode. Every
// route is: signed in -> admin (or internal, internal mode) in the database -> META_ADS_MODE ->
// Meta credentials present -> the campaign belongs to an internal account (or
// to an admin). Customers get nothing: a non-admin sees 403, and the status
// route says enabled:false. The gate order is deliberate: a non-admin learns
// nothing about the flag.
//
// Spend is INTERNAL (3PandaLabs pays Meta from its own card): no wallet, no
// plan billing, no campaigns.status change. Meta state lives in meta_* columns.

// Who may use Meta, read from the DATABASE at request time (never the token):
// an admin not in test-as-customer mode, or, only when META_ADS_MODE=internal,
// an account marked users.is_internal (which reaches its OWN campaigns only).
// Internal non-admins SEND FOR APPROVAL and pause; an admin creates and goes live.
type MetaCaller = { allowed: boolean; admin: boolean };

async function metaCaller(userId: string): Promise<MetaCaller> {
  const [me] = await db
    .select({
      role: users.role,
      deletedAt: users.deletedAt,
      testAsCustomer: users.testAsCustomer,
      isInternal: users.isInternal,
      metaAdsEnabled: users.metaAdsEnabled,
    })
    .from(users)
    .where(eq(users.id, userId));
  return metaCallerDecision(
    metaAdsMode(),
    me
      ? { role: me.role, isInternal: me.isInternal, testAsCustomer: me.testAsCustomer, deleted: !!me.deletedAt, metaAdsEnabled: me.metaAdsEnabled }
      : null,
  );
}

const callers = new WeakMap<FastifyRequest, MetaCaller>();

async function requireMetaUser(req: FastifyRequest, reply: FastifyReply) {
  const c = await metaCaller(req.userId!);
  if (!c.allowed) return reply.code(403).send({ error: "admin_role_required" });
  callers.set(req, c);
}

/** After requireMetaUser: only a real admin. Internal viewers are refused. */
async function requireMetaAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (callers.get(req)?.admin !== true) return reply.code(403).send({ error: "admin_role_required" });
}

async function loadMetaCampaign(campaignId: string, req: FastifyRequest, reply: FastifyReply) {
  const adminId = req.userId!;
  const isAdmin = callers.get(req)?.admin === true;
  const [row] = await db
    .select({ campaign: campaigns, ownerInternal: users.isInternal, ownerRole: users.role, ownerAllowlisted: users.metaAdsEnabled })
    .from(campaigns)
    .innerJoin(users, eq(users.id, campaigns.userId))
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  if (!row) {
    reply.code(404).send({ error: "not_found" });
    return null;
  }
  const allowed =
    row.campaign.userId === adminId ||
    (isAdmin &&
      (row.ownerInternal || row.ownerRole === "admin" || (metaAdsMode() === "allowlist" && row.ownerAllowlisted)));
  if (!allowed) {
    // Same 404 as a missing row: no oracle for other customers' campaign ids.
    reply.code(404).send({ error: "not_found" });
    return null;
  }
  return row.campaign;
}

function sendLaunchError(reply: FastifyReply, e: unknown) {
  if (e instanceof MetaLaunchError) {
    return reply.code(e.status).send({ error: e.code, detail: e.detail, ...e.extra });
  }
  throw e;
}

const params = z.object({ campaignId: z.string().uuid() });

async function viewFor(c: typeof campaigns.$inferSelect, admin: boolean) {
  const acct = c.metaAdAccountId ? await loadAccount(c.metaAdAccountId) : null;
  return {
    campaignId: c.id,
    status: c.metaStatus,
    // Meta ids and the ad account are admin tooling.
    ids: admin ? { campaign: c.metaCampaignId, adSet: c.metaAdSetId, ad: c.metaAdId } : { campaign: null, adSet: null, ad: null },
    adAccountId: admin ? (c.metaAdAccountId ?? null) : null,
    error: c.metaError,
    draftedAt: c.metaDraftedAt,
    launchedAt: c.metaLaunchedAt,
    approval: {
      status: c.metaApprovalStatus,
      reason: c.metaApprovalReason,
      requestedAt: c.metaApprovalRequestedAt,
      reviewedAt: c.metaApprovalReviewedAt,
    },
    display: metaDisplay({
      approvalStatus: c.metaApprovalStatus,
      approvalReason: c.metaApprovalReason,
      metaStatus: c.metaStatus,
      effectiveStatus: c.metaEffectiveStatus,
      reviewFeedback: c.metaReviewFeedback,
      metaError: c.metaError,
      accountStatus: acct?.status ?? null,
    }),
    statusCheckedAt: c.metaStatusCheckedAt,
    billing: "internal" as const,
  };
}

export async function metaAdsRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireAuth);

  // For the web UI: should it show the Meta option at all? 200 for anyone
  // signed in; enabled only for an admin, or an internal account in internal mode.
  app.get("/meta-ads/status", async (req) => {
    if (!isMetaAdsEnabled()) return { enabled: false };
    const c = await metaCaller(req.userId!);
    if (!c.allowed) return { enabled: false };
    return { enabled: true, mode: metaAdsMode(), allowed: true, admin: c.admin, configured: metaGate().ok };
  });

  const guarded = { onRequest: [requireAuth, requireMetaUser] };
  const adminOnly = { onRequest: [requireAuth, requireMetaUser, requireMetaAdmin] };

  app.get("/campaigns/:campaignId/meta", { ...guarded, schema: { params } }, async (req, reply) => {
    const gate = metaGate();
    if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
    const { campaignId } = req.params as z.infer<typeof params>;
    const c = await loadMetaCampaign(campaignId, req, reply);
    if (!c) return;
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    return {
      ...(await viewFor(c, callers.get(req)?.admin === true)),
      metrics: await metaCampaignMetrics(campaignId, since),
    };
  });

  // Admin tools: validate / create the paused draft / go live.
  app.post("/campaigns/:campaignId/meta/validate", { ...adminOnly, schema: { params } }, async (req, reply) => {
    const gate = metaGate();
    if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
    const { campaignId } = req.params as z.infer<typeof params>;
    const c = await loadMetaCampaign(campaignId, req, reply);
    if (!c) return;
    try {
      return await validateMeta(c);
    } catch (e) {
      return sendLaunchError(reply, e);
    }
  });

  app.post("/campaigns/:campaignId/meta/draft", { ...adminOnly, schema: { params } }, async (req, reply) => {
    const gate = metaGate();
    if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
    const { campaignId } = req.params as z.infer<typeof params>;
    const c = await loadMetaCampaign(campaignId, req, reply);
    if (!c) return;
    try {
      const row = await draftMeta(c);
      req.log.info({ actor: req.userId, campaignId, metaCampaignId: row.metaCampaignId }, "meta draft created (paused)");
      return { status: row.metaStatus, ids: { campaign: row.metaCampaignId, adSet: row.metaAdSetId, ad: row.metaAdId } };
    } catch (e) {
      return sendLaunchError(reply, e);
    }
  });

  app.post(
    "/campaigns/:campaignId/meta/go-live",
    { ...adminOnly, schema: { params, body: z.object({ confirm: z.literal(true) }) } },
    async (req, reply) => {
      const gate = metaGate();
      if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
      const { campaignId } = req.params as z.infer<typeof params>;
      const c = await loadMetaCampaign(campaignId, req, reply);
      if (!c) return;
      try {
        const row = await goLiveMeta(c);
        req.log.info({ actor: req.userId, campaignId }, "meta campaign activated");
        return { status: row.metaStatus, launchedAt: row.metaLaunchedAt };
      } catch (e) {
        return sendLaunchError(reply, e);
      }
    },
  );

  // Viewers (and admins) can always pause their own ad.
  app.post("/campaigns/:campaignId/meta/pause", { ...guarded, schema: { params } }, async (req, reply) => {
    const gate = metaGate();
    if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
    const { campaignId } = req.params as z.infer<typeof params>;
    const c = await loadMetaCampaign(campaignId, req, reply);
    if (!c) return;
    try {
      const row = await pauseMeta(c);
      return { status: row.metaStatus };
    } catch (e) {
      return sendLaunchError(reply, e);
    }
  });

  // Internal viewer: validate on the server, then wait for an admin. Nothing is created at Meta.
  app.post("/campaigns/:campaignId/meta/request-approval", { ...guarded, schema: { params } }, async (req, reply) => {
    if (callers.get(req)?.admin === true) return reply.code(409).send({ error: "admin_uses_direct_flow" });
    const gate = metaGate();
    if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
    const { campaignId } = req.params as z.infer<typeof params>;
    const c = await loadMetaCampaign(campaignId, req, reply);
    if (!c) return;
    try {
      const row = await requestMetaApproval(c);
      req.log.info({ actor: req.userId, campaignId }, "meta approval requested");
      return { approval: { status: row.metaApprovalStatus, requestedAt: row.metaApprovalRequestedAt } };
    } catch (e) {
      return sendLaunchError(reply, e);
    }
  });

  // ---- Admin: approval queue --------------------------------------------
  const listQuery = z.object({ status: z.enum(["pending", "needs_draft", "rejected", "all"]).optional() });

  app.get("/admin/meta-approvals", { ...adminOnly, schema: { querystring: listQuery } }, async (req, reply) => {
    if (!isMetaAdsEnabled()) return reply.code(403).send({ error: "meta_ads_not_enabled" });
    const status = (req.query as z.infer<typeof listQuery>).status ?? "pending";
    const where =
      status === "pending"
        ? eq(campaigns.metaApprovalStatus, "pending_approval")
        : status === "rejected"
          ? eq(campaigns.metaApprovalStatus, "rejected")
          : status === "needs_draft"
            ? and(eq(campaigns.metaApprovalStatus, "approved"), isNull(campaigns.metaAdId))
            : undefined;
    const rows = await db
      .select({
        id: campaigns.id,
        name: campaigns.name,
        businessName: campaigns.businessName,
        landingUrl: campaigns.landingUrl,
        dailyBudgetCents: campaigns.dailyBudgetCents,
        currencyCode: campaigns.currencyCode,
        approvalStatus: campaigns.metaApprovalStatus,
        approvalReason: campaigns.metaApprovalReason,
        requestedAt: campaigns.metaApprovalRequestedAt,
        metaStatus: campaigns.metaStatus,
        metaError: campaigns.metaError,
        ownerEmail: users.email,
        ownerLabel: users.internalLabel,
      })
      .from(campaigns)
      .innerJoin(users, eq(users.id, campaigns.userId))
      .where(
        and(
          metaAdsMode() === "allowlist" ? or(eq(users.isInternal, true), eq(users.metaAdsEnabled, true)) : eq(users.isInternal, true),
          where,
        ),
      )
      .orderBy(desc(campaigns.metaApprovalRequestedAt))
      .limit(100);
    return { status, approvals: rows.map(({ ownerEmail, ownerLabel, ...r }) => ({ ...r, owner: ownerLabel || ownerEmail })) };
  });

  const decisionBody = z.discriminatedUnion("decision", [
    z.object({ decision: z.literal("approve"), goLive: z.boolean().optional() }),
    z.object({ decision: z.literal("reject"), reason: z.string().max(1000) }),
  ]);

  app.post(
    "/admin/meta-approvals/:campaignId",
    { ...adminOnly, schema: { params, body: decisionBody } },
    async (req, reply) => {
      const gate = metaGate();
      if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
      const { campaignId } = req.params as z.infer<typeof params>;
      const c = await loadMetaCampaign(campaignId, req, reply);
      if (!c) return;
      const body = req.body as z.infer<typeof decisionBody>;
      try {
        const row = await decideMetaApproval(
          c,
          req.userId!,
          body.decision === "approve" ? { decision: "approve", goLive: body.goLive === true } : { decision: "reject", reason: body.reason },
        );
        req.log.info({ actor: req.userId, campaignId, decision: body.decision }, "meta approval decided");
        return { approval: { status: row.metaApprovalStatus, reason: row.metaApprovalReason }, status: row.metaStatus };
      } catch (e) {
        return sendLaunchError(reply, e);
      }
    },
  );

  // ---- Admin: the customer allowlist (allowlist mode only) --------------------
  // Admin-managed, never self-serve. Setting this does nothing unless
  // META_ADS_MODE=allowlist, and turning it off does NOT pause running ads.
  app.get("/admin/meta-allowlist", adminOnly, async (_req, reply) => {
    if (!isMetaAdsEnabled()) return reply.code(403).send({ error: "meta_ads_not_enabled" });
    const rows = await db
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.metaAdsEnabled, true), isNull(users.deletedAt)))
      .limit(200);
    return { mode: metaAdsMode(), users: rows };
  });

  const allowBody = z.object({ email: z.string().trim().toLowerCase().email().max(254), enabled: z.boolean() });

  app.post("/admin/meta-allowlist", { ...adminOnly, schema: { body: allowBody } }, async (req, reply) => {
    if (!isMetaAdsEnabled()) return reply.code(403).send({ error: "meta_ads_not_enabled" });
    const b = req.body as z.infer<typeof allowBody>;
    const [u] = await db
      .select({ id: users.id, role: users.role, isInternal: users.isInternal, testOwnerId: users.testOwnerId, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.email, b.email))
      .limit(1);
    if (!u || u.deletedAt) return reply.code(404).send({ error: "not_found" });
    // Admins and internal accounts already have access; test customers never get Meta.
    if (u.role === "admin" || u.isInternal) return reply.code(409).send({ error: "already_has_access" });
    if (u.testOwnerId) return reply.code(409).send({ error: "test_customer" });
    await db.update(users).set({ metaAdsEnabled: b.enabled }).where(eq(users.id, u.id));
    req.log.info({ actor: req.userId, target: u.id, enabled: b.enabled }, "meta allowlist changed");
    return { email: b.email, enabled: b.enabled };
  });

  // ---- Admin: ad account pool --------------------------------------------
  app.get("/admin/meta-ad-accounts", adminOnly, async (_req, reply) => {
    if (!isMetaAdsEnabled()) return reply.code(403).send({ error: "meta_ads_not_enabled" });
    const [pool, usage] = await Promise.all([listPool(), accountUsage()]);
    return {
      fallbackToEnv: pool.length > 0 && pool.every((a) => a.source === "env"),
      accounts: pool.map((a) => {
        const used = usage.get(a.adAccountId) ?? 0;
        return { ...a, usedCents: used, headroomCents: a.dailySpendCapCents - used };
      }),
    };
  });

  const addBody = z.object({
    adAccountId: z.string().trim().regex(/^(act_)?\d{5,20}$/),
    pageId: z.string().trim().regex(/^\d+$/).optional(),
    instagramActorId: z.string().trim().regex(/^\d+$/).optional(),
    dailySpendCapCents: z.number().int().min(100).max(10_000_000).optional(),
    notes: z.string().max(500).optional(),
  });

  app.post("/admin/meta-ad-accounts", { ...adminOnly, schema: { body: addBody } }, async (req, reply) => {
    if (!isMetaAdsEnabled()) return reply.code(403).send({ error: "meta_ads_not_enabled" });
    const b = req.body as z.infer<typeof addBody>;
    const id = b.adAccountId.replace(/^act_/, "");
    const [row] = await db
      .insert(metaAdAccounts)
      .values({
        adAccountId: id,
        pageId: b.pageId ?? null,
        instagramActorId: b.instagramActorId ?? null,
        dailySpendCapCents: b.dailySpendCapCents ?? defaultAccountCapCents(),
        notes: b.notes ?? null,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return reply.code(409).send({ error: "account_exists" });
    req.log.info({ actor: req.userId, adAccountId: id }, "meta ad account added");
    return reply.code(201).send(row);
  });

  const patchBody = z.object({
    status: z.enum(["active", "paused", "disabled"]).optional(),
    dailySpendCapCents: z.number().int().min(100).max(10_000_000).optional(),
    notes: z.string().max(500).nullable().optional(),
  });

  app.patch(
    "/admin/meta-ad-accounts/:adAccountId",
    { ...adminOnly, schema: { params: z.object({ adAccountId: z.string().regex(/^\d{5,20}$/) }), body: patchBody } },
    async (req, reply) => {
      if (!isMetaAdsEnabled()) return reply.code(403).send({ error: "meta_ads_not_enabled" });
      const { adAccountId } = req.params as { adAccountId: string };
      const b = req.body as z.infer<typeof patchBody>;
      const set: Partial<typeof metaAdAccounts.$inferInsert> = {};
      if (b.status) set.status = b.status;
      if (b.dailySpendCapCents !== undefined) set.dailySpendCapCents = b.dailySpendCapCents;
      if (b.notes !== undefined) set.notes = b.notes;
      if (Object.keys(set).length === 0) return reply.code(400).send({ error: "nothing_to_change" });
      const [row] = await db.update(metaAdAccounts).set(set).where(eq(metaAdAccounts.adAccountId, adAccountId)).returning();
      if (!row) return reply.code(404).send({ error: "not_found" });
      req.log.info({ actor: req.userId, adAccountId, ...set }, "meta ad account changed");
      return row;
    },
  );
}
