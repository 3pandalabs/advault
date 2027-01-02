import { asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/plugin.js";
import { db } from "../db/index.js";
import { campaigns, users } from "../db/schema.js";
import { notifyOps } from "../lib/ops/notify.js";
import { loadOwnedCampaign } from "../lib/ownership.js";
import { formatMinor, type Currency } from "../lib/pricing/index.js";
import { isSpendLocked } from "../lib/spendApproval/index.js";
import { SPEND_LOCK_DETAIL, spendLock, spendTotalMinor } from "../lib/spendApproval/policy.js";

// The money lock for our own ads (lib/spendApproval/policy.ts): the owner asks
// for a total, an admin approves that exact total, launch sends it to Google as
// the whole campaign's budget.
//
// Approving needs a signed-in admin, re-read from the database. The
// ADMIN_ANALYTICS_TOKEN is NOT accepted: scripts hold it, and a person has to
// say yes to spending.

async function requireDbAdmin(req: FastifyRequest, reply: FastifyReply) {
  const [me] = await db
    .select({ role: users.role, deletedAt: users.deletedAt, testAsCustomer: users.testAsCustomer })
    .from(users)
    .where(eq(users.id, req.userId!));
  if (!me || me.deletedAt || me.role !== "admin" || me.testAsCustomer) return reply.code(403).send({ error: "admin_role_required" });
}

const params = z.object({ campaignId: z.string().uuid() });
// The total the person saw on screen. Anything else is refused, so nobody
// approves an amount that changed under them.
const requestBody = z.object({ totalMinor: z.number().int().positive() });
const decisionBody = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve"), totalMinor: z.number().int().positive() }),
  z.object({ decision: z.literal("reject"), reason: z.string().trim().min(1).max(500) }),
]);

const CHANGED = { error: "spend_total_changed", detail: "The total changed. Reload the page and check it again." };

export async function spendApprovalRoutes(app: FastifyInstance) {
  app.get("/campaigns/:campaignId/spend-approval", { onRequest: requireAuth, schema: { params } }, async (req, reply) => {
    const c = await loadOwnedCampaign((req.params as { campaignId: string }).campaignId, req.userId!, reply);
    if (!c) return;
    const lock = spendLock(c);
    return {
      needed: await isSpendLocked(c),
      totalMinor: spendTotalMinor(c),
      runDays: c.runDays,
      currencyCode: c.currencyCode,
      state: lock.ok ? "approved" : lock.error,
      detail: lock.ok ? null : SPEND_LOCK_DETAIL[lock.error],
      reason: c.spendApprovalReason,
      capMinor: c.spendCapMinor,
    };
  });

  app.post(
    "/campaigns/:campaignId/spend-approval",
    { onRequest: requireAuth, schema: { params, body: requestBody } },
    async (req, reply) => {
      const c = await loadOwnedCampaign((req.params as { campaignId: string }).campaignId, req.userId!, reply);
      if (!c) return;
      if (c.googleCampaignResourceName) return reply.code(409).send({ error: "already_launched" });
      const totalMinor = spendTotalMinor(c);
      if (totalMinor === null) {
        return reply.code(409).send({ error: "run_length_required", detail: SPEND_LOCK_DETAIL.run_length_required });
      }
      if (totalMinor !== (req.body as { totalMinor: number }).totalMinor) return reply.code(409).send(CHANGED);
      // Asking twice changes nothing, and never takes an approval back.
      const now = spendLock(c);
      if (now.ok || now.error === "spend_approval_pending") return { status: c.spendApprovalStatus, totalMinor };
      await db
        .update(campaigns)
        .set({
          spendApprovalStatus: "pending",
          spendApprovalTotalMinor: totalMinor,
          spendApprovalRunDays: c.runDays,
          spendApprovalReason: null,
          spendApprovalRequestedAt: new Date(),
          spendApprovalReviewedBy: null,
          spendApprovalReviewedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, c.id));
      await notifyOps({
        title: `AdVault: approve ${formatMinor(totalMinor, c.currencyCode as Currency)} for ${c.businessName}?`,
        message: `"${c.name}": ${formatMinor(c.dailyBudgetCents, c.currencyCode as Currency)} a day for ${c.runDays} days. Approve it on the Internal campaigns page. Nothing runs before that.`,
        priority: 3,
        tags: ["moneybag"],
      }).catch((err) => req.log.warn({ err }, "spend approval alert failed"));
      return { status: "pending", totalMinor };
    },
  );

  app.get("/admin/spend-approvals", { onRequest: [requireAuth, requireDbAdmin] }, async () => {
    const rows = await db
      .select({
        id: campaigns.id,
        name: campaigns.name,
        businessName: campaigns.businessName,
        dailyBudgetCents: campaigns.dailyBudgetCents,
        runDays: campaigns.runDays,
        currencyCode: campaigns.currencyCode,
        targetCountries: campaigns.targetCountries,
        targetZipCodes: campaigns.targetZipCodes,
        landingUrl: campaigns.landingUrl,
        spendApprovalStatus: campaigns.spendApprovalStatus,
        spendApprovalTotalMinor: campaigns.spendApprovalTotalMinor,
        spendApprovalRunDays: campaigns.spendApprovalRunDays,
        requestedAt: campaigns.spendApprovalRequestedAt,
        ownerLabel: users.internalLabel,
        ownerEmail: users.email,
      })
      .from(campaigns)
      .innerJoin(users, eq(users.id, campaigns.userId))
      .where(eq(campaigns.spendApprovalStatus, "pending"))
      .orderBy(asc(campaigns.spendApprovalRequestedAt));
    return {
      approvals: rows.map((r) => {
        const lock = spendLock(r);
        return {
          id: r.id,
          name: r.name,
          businessName: r.businessName,
          owner: r.ownerLabel || r.ownerEmail,
          dailyBudgetCents: r.dailyBudgetCents,
          runDays: r.spendApprovalRunDays,
          totalMinor: r.spendApprovalTotalMinor,
          currencyCode: r.currencyCode,
          targetCountries: r.targetCountries,
          zipCount: r.targetZipCodes.length,
          landingUrl: r.landingUrl,
          requestedAt: r.requestedAt,
          // The owner edited it since asking: it can't be approved as is.
          changed: !lock.ok && lock.error !== "spend_approval_pending",
        };
      }),
    };
  });

  app.post(
    "/admin/spend-approvals/:campaignId",
    { onRequest: [requireAuth, requireDbAdmin], schema: { params, body: decisionBody } },
    async (req, reply) => {
      const { campaignId } = req.params as { campaignId: string };
      const body = req.body as z.infer<typeof decisionBody>;
      // Locked, so an edit can't slip between the check and the write.
      return db.transaction(async (tx) => {
        const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).for("update");
        if (!c) return reply.code(404).send({ error: "not_found" });
        if (c.spendApprovalStatus !== "pending") return reply.code(409).send({ error: "not_pending", detail: "This total is not waiting for approval." });
        if (body.decision === "approve") {
          const lock = spendLock(c);
          const current = !lock.ok && lock.error === "spend_approval_pending";
          if (!current || c.spendApprovalTotalMinor !== body.totalMinor) return reply.code(409).send(CHANGED);
        }
        await tx
          .update(campaigns)
          .set({
            spendApprovalStatus: body.decision === "approve" ? "approved" : "rejected",
            spendApprovalReason: body.decision === "reject" ? body.reason : null,
            spendApprovalReviewedBy: req.userId!,
            spendApprovalReviewedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(campaigns.id, campaignId));
        return { status: body.decision === "approve" ? "approved" : "rejected", totalMinor: c.spendApprovalTotalMinor };
      });
    },
  );
}
