import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAdminOrAnalyticsToken } from "../auth/adminAccess.js";
import { funnelRows, recordUtmLanding } from "../lib/funnel/index.js";
import { resolveRange, totalsBySource } from "../lib/funnel/policy.js";
import { createIpLimiter } from "../lib/siteVisits/policy.js";

// Funnel by traffic source (2026-12-15, migration 0057).
//  - POST /track/landing: public beacon, once per browser session when the URL
//    carries utm_source / utm_campaign. Always 204 (same answer for ignored,
//    capped or garbage). IP only an in-memory rate-limit key, never stored.
//  - GET /admin/funnel: admin session or ADMIN_ANALYTICS_TOKEN; read-only.

const landing = z.object({
  source: z.string().max(200).optional(),
  medium: z.string().max(200).optional(),
  campaign: z.string().max(200).optional(),
});

export async function funnelRoutes(app: FastifyInstance) {
  const allow = createIpLimiter();
  app.post("/track/landing", { schema: { body: landing } }, async (req, reply) => {
    if (allow(req.ip)) {
      try {
        await recordUtmLanding(req.body);
      } catch (err) {
        req.log.warn({ err }, "track_landing_failed");
      }
    }
    return reply.code(204).send();
  });

  app.get("/admin/funnel", { onRequest: requireAdminOrAnalyticsToken }, async (req, reply) => {
    const q = req.query as { from?: string; to?: string };
    const range = resolveRange(q.from, q.to);
    if (!range) return reply.code(400).send({ error: "invalid_range" });
    const rows = await funnelRows(range.from, range.to);
    return { from: range.from, to: range.to, bySource: totalsBySource(rows), rows };
  });
}
