import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/plugin.js";
import { db } from "../db/index.js";
import { campaigns, users } from "../db/schema.js";
import { MetaLaunchError, draftMeta, goLiveMeta, pauseMeta, validateMeta } from "../lib/metaAds/launchMeta.js";
import { isMetaAdsEnabled, metaAdsMode, metaGate } from "../lib/metaAds/env.js";
import { metaCampaignMetrics } from "../lib/metaAds/metrics.js";

// Meta (Facebook + Instagram) ads for INTERNAL products, admin-only. Every
// route is: signed in -> admin in the database -> META_ADS_MODE=admin ->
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
type MetaCaller = { allowed: boolean; admin: boolean };

async function metaCaller(userId: string): Promise<MetaCaller> {
  const [me] = await db
    .select({ role: users.role, deletedAt: users.deletedAt, testAsCustomer: users.testAsCustomer, isInternal: users.isInternal })
    .from(users)
    .where(eq(users.id, userId));
  if (!me || me.deletedAt) return { allowed: false, admin: false };
  if (me.role === "admin" && !me.testAsCustomer) return { allowed: true, admin: true };
  if (metaAdsMode() === "internal" && me.isInternal) return { allowed: true, admin: false };
  return { allowed: false, admin: false };
}

const callers = new WeakMap<FastifyRequest, MetaCaller>();

async function requireMetaUser(req: FastifyRequest, reply: FastifyReply) {
  const c = await metaCaller(req.userId!);
  if (!c.allowed) return reply.code(403).send({ error: "admin_role_required" });
  callers.set(req, c);
}

async function loadMetaCampaign(campaignId: string, req: FastifyRequest, reply: FastifyReply) {
  const adminId = req.userId!;
  const isAdmin = callers.get(req)?.admin === true;
  const [row] = await db
    .select({ campaign: campaigns, ownerInternal: users.isInternal, ownerRole: users.role })
    .from(campaigns)
    .innerJoin(users, eq(users.id, campaigns.userId))
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  if (!row) {
    reply.code(404).send({ error: "not_found" });
    return null;
  }
  const allowed =
    row.campaign.userId === adminId || (isAdmin && (row.ownerInternal || row.ownerRole === "admin"));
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

export async function metaAdsRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireAuth);

  // For the web UI: should it show the Meta option at all? 200 for anyone
  // signed in; true only for an admin while the flag is on.
  app.get("/meta-ads/status", async (req) => {
    if (!isMetaAdsEnabled()) return { enabled: false };
    if (!(await metaCaller(req.userId!)).allowed) return { enabled: false };
    return { enabled: true, mode: metaAdsMode(), allowed: true, configured: metaGate().ok };
  });

  const guarded = { onRequest: [requireAuth, requireMetaUser] };

  app.get("/campaigns/:campaignId/meta", { ...guarded, schema: { params } }, async (req, reply) => {
    const gate = metaGate();
    if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
    const { campaignId } = req.params as z.infer<typeof params>;
    const c = await loadMetaCampaign(campaignId, req, reply);
    if (!c) return;
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    return {
      campaignId,
      status: c.metaStatus,
      ids: { campaign: c.metaCampaignId, adSet: c.metaAdSetId, ad: c.metaAdId },
      error: c.metaError,
      draftedAt: c.metaDraftedAt,
      launchedAt: c.metaLaunchedAt,
      billing: "internal",
      metrics: await metaCampaignMetrics(campaignId, since),
    };
  });

  app.post("/campaigns/:campaignId/meta/validate", { ...guarded, schema: { params } }, async (req, reply) => {
    const gate = metaGate();
    if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
    const { campaignId } = req.params as z.infer<typeof params>;
    const c = await loadMetaCampaign(campaignId, req, reply);
    if (!c) return;
    try {
      return await validateMeta(c, gate.config);
    } catch (e) {
      return sendLaunchError(reply, e);
    }
  });

  app.post("/campaigns/:campaignId/meta/draft", { ...guarded, schema: { params } }, async (req, reply) => {
    const gate = metaGate();
    if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
    const { campaignId } = req.params as z.infer<typeof params>;
    const c = await loadMetaCampaign(campaignId, req, reply);
    if (!c) return;
    try {
      const row = await draftMeta(c, gate.config);
      req.log.info({ actor: req.userId, campaignId, metaCampaignId: row.metaCampaignId }, "meta draft created (paused)");
      return { status: row.metaStatus, ids: { campaign: row.metaCampaignId, adSet: row.metaAdSetId, ad: row.metaAdId } };
    } catch (e) {
      return sendLaunchError(reply, e);
    }
  });

  app.post(
    "/campaigns/:campaignId/meta/go-live",
    { ...guarded, schema: { params, body: z.object({ confirm: z.literal(true) }) } },
    async (req, reply) => {
      const gate = metaGate();
      if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
      const { campaignId } = req.params as z.infer<typeof params>;
      const c = await loadMetaCampaign(campaignId, req, reply);
      if (!c) return;
      try {
        const row = await goLiveMeta(c, gate.config);
        req.log.info({ actor: req.userId, campaignId }, "meta campaign activated");
        return { status: row.metaStatus, launchedAt: row.metaLaunchedAt };
      } catch (e) {
        return sendLaunchError(reply, e);
      }
    },
  );

  app.post("/campaigns/:campaignId/meta/pause", { ...guarded, schema: { params } }, async (req, reply) => {
    const gate = metaGate();
    if (!gate.ok) return reply.code(gate.status).send({ error: gate.error });
    const { campaignId } = req.params as z.infer<typeof params>;
    const c = await loadMetaCampaign(campaignId, req, reply);
    if (!c) return;
    try {
      const row = await pauseMeta(c, gate.config);
      return { status: row.metaStatus };
    } catch (e) {
      return sendLaunchError(reply, e);
    }
  });
}
