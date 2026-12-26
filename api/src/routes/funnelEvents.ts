import type { FastifyInstance } from "fastify";
import { requireAdminOrAnalyticsToken } from "../auth/adminAccess.js";
import { funnelEventsReport, recordEvents } from "../lib/funnelEvents/index.js";
import { EVENTS_PER_IP_PER_HOUR, MAX_BODY_BYTES, coarseClient, eventsBody, optedOut } from "../lib/funnelEvents/policy.js";
import { resolveRange } from "../lib/funnel/policy.js";
import { createIpLimiter } from "../lib/siteVisits/policy.js";

// First-party funnel events (2026-12-26, migration 0063, lib/funnelEvents).
//  - POST /events: public beacon, batch of <= 10, 2 KB cap, strict allow-list.
//    Unknown events / prop keys => 400. DNT / Sec-GPC => 204, nothing stored.
//    Rate-limited per IP in memory (IP never stored). Staff sessions are not counted.
//  - GET /admin/funnel-events: admin session or ADMIN_ANALYTICS_TOKEN; read-only.

export async function funnelEventRoutes(app: FastifyInstance) {
  const allow = createIpLimiter(EVENTS_PER_IP_PER_HOUR);

  // navigator.sendBeacon sends a CORS-simple text/plain body (no preflight); parse it as JSON.
  // Scoped to this plugin, so no other route changes behaviour.
  app.addContentTypeParser("text/plain", { parseAs: "string", bodyLimit: MAX_BODY_BYTES }, (_req, body, done) => {
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(Object.assign(new Error("invalid_json"), { statusCode: 400 }), undefined);
    }
  });

  app.post("/events", { bodyLimit: MAX_BODY_BYTES, schema: { body: eventsBody } }, async (req, reply) => {
    if (optedOut(req.headers)) return reply.code(204).send();
    // Admins and test-customer sessions are staff clicking around, not visitors.
    if (req.userRole === "admin" || req.testOwnerClaim) return reply.code(204).send();
    if (!allow(req.ip)) return reply.code(429).send({ error: "rate_limited" });
    try {
      const ua = req.headers["user-agent"];
      await recordEvents(req.body as never, { userId: req.userId ?? null, ...coarseClient(typeof ua === "string" ? ua : undefined) });
    } catch (err) {
      req.log.warn({ err }, "funnel_events_failed");
    }
    return reply.code(204).send();
  });

  app.get("/admin/funnel-events", { onRequest: requireAdminOrAnalyticsToken }, async (req, reply) => {
    const q = req.query as { from?: string; to?: string };
    const range = resolveRange(q.from, q.to);
    if (!range) return reply.code(400).send({ error: "invalid_range" });
    return funnelEventsReport(range.from, range.to);
  });
}
