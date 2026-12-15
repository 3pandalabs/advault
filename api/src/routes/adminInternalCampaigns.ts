import { desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireAuth } from "../auth/plugin.js";
import { db } from "../db/index.js";
import { campaigns, users } from "../db/schema.js";

// Admin "Internal campaigns" tab: every campaign owned by an internal account
// (users.is_internal: AdVault, RsvpVault, SiteVault, ... logins), newest first.
// Admins can open these on the campaign page (lib/ownership loadCampaignForViewer).
// The caller's role is re-read from the database, like /admin/users.

async function requireDbAdmin(req: FastifyRequest, reply: FastifyReply) {
  const [me] = await db
    .select({ role: users.role, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, req.userId!));
  if (!me || me.deletedAt || me.role !== "admin") return reply.code(403).send({ error: "admin_role_required" });
}

export async function adminInternalCampaignRoutes(app: FastifyInstance) {
  app.get("/admin/internal-campaigns", { onRequest: [requireAuth, requireDbAdmin] }, async () => {
    const rows = await db
      .select({
        id: campaigns.id,
        name: campaigns.name,
        status: campaigns.status,
        createdAt: campaigns.createdAt,
        googleCampaignResourceName: campaigns.googleCampaignResourceName,
        metaStatus: campaigns.metaStatus,
        ownerEmail: users.email,
        ownerDisplayName: users.displayName,
        ownerLabel: users.internalLabel,
      })
      .from(campaigns)
      .innerJoin(users, eq(users.id, campaigns.userId))
      .where(eq(users.isInternal, true))
      .orderBy(desc(campaigns.createdAt));
    return {
      campaigns: rows.map((r) => ({
        id: r.id,
        name: r.name,
        owner: r.ownerLabel || r.ownerDisplayName || r.ownerEmail,
        status: r.status,
        createdAt: r.createdAt,
        youtubeLaunched: Boolean(r.googleCampaignResourceName),
        metaStatus: r.metaStatus,
      })),
    };
  });
}
