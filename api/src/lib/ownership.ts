import { and, eq } from "drizzle-orm";
import type { FastifyReply } from "fastify";
import { db } from "../db/index.js";
import { adAccounts, assets, campaigns, creatives, users } from "../db/schema.js";

// Every "does this user own this row" check funnels through here, so the answer
// to "can route X reach row Y" is one grep rather than a reading of every
// handler.
//
// All of these answer 404, never 403, for a row that exists but belongs to
// someone else. A 403 confirms the id is real, which turns a sequential-ish id
// space into an enumeration oracle for how many campaigns the platform has.

export async function loadOwnedCampaign(campaignId: string, userId: string, reply: FastifyReply) {
  const [row] = await db
    .select()
    .from(campaigns)
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.userId, userId)))
    .limit(1);
  if (!row) {
    reply.code(404).send({ error: "not_found" });
    return null;
  }
  return row;
}

/**
 * READ-ONLY viewer check for the campaign page. Returns the campaign for:
 *  - its owner (exactly as loadOwnedCampaign), or
 *  - an admin viewing a campaign whose owner is an INTERNAL account
 *    (users.is_internal): our own AdVault / RsvpVault / SiteVault / ... logins.
 * The admin role is re-read from the database (a just-demoted admin, whose
 * access token still says "admin", is refused), and an admin in "test as
 * customer" mode is treated as a customer. Everyone else gets the same 404 as
 * a missing row. Use ONLY on GET routes; every write stays on
 * loadOwnedCampaign (the Meta routes have their own admin check).
 */
export async function loadCampaignForViewer(campaignId: string, viewerId: string, reply: FastifyReply) {
  const [row] = await db
    .select({ campaign: campaigns, ownerInternal: users.isInternal })
    .from(campaigns)
    .innerJoin(users, eq(users.id, campaigns.userId))
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  if (row) {
    if (row.campaign.userId === viewerId) return row.campaign;
    if (row.ownerInternal) {
      const [me] = await db
        .select({ role: users.role, deletedAt: users.deletedAt, testAsCustomer: users.testAsCustomer })
        .from(users)
        .where(eq(users.id, viewerId))
        .limit(1);
      if (me && me.role === "admin" && !me.deletedAt && !me.testAsCustomer) return row.campaign;
    }
  }
  reply.code(404).send({ error: "not_found" });
  return null;
}

export async function loadOwnedAsset(assetId: string, userId: string, reply: FastifyReply) {
  const [row] = await db
    .select()
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.userId, userId)))
    .limit(1);
  if (!row) {
    reply.code(404).send({ error: "not_found" });
    return null;
  }
  return row;
}

export async function loadOwnedAdAccount(adAccountId: string, userId: string, reply: FastifyReply) {
  const [row] = await db
    .select()
    .from(adAccounts)
    .where(and(eq(adAccounts.id, adAccountId), eq(adAccounts.userId, userId)))
    .limit(1);
  if (!row) {
    reply.code(404).send({ error: "not_found" });
    return null;
  }
  return row;
}

// Creatives have no userId of their own — ownership is inherited through the
// campaign. Joining here rather than trusting a campaignId from the request
// body is what stops a caller pairing their own campaign id with someone
// else's creative id.
export async function loadOwnedCreative(creativeId: string, userId: string, reply: FastifyReply) {
  const [row] = await db
    .select({ creative: creatives, campaign: campaigns })
    .from(creatives)
    .innerJoin(campaigns, eq(creatives.campaignId, campaigns.id))
    .where(and(eq(creatives.id, creativeId), eq(campaigns.userId, userId)))
    .limit(1);
  if (!row) {
    reply.code(404).send({ error: "not_found" });
    return null;
  }
  return row;
}
