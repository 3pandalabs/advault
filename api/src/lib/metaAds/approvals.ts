import { and, eq, isNull, or } from "drizzle-orm";
import { db } from "../../db/index.js";
import { campaigns } from "../../db/schema.js";
import { decisionTransition, requestTransition, type MetaApprovalStatus } from "./approval.js";
import { MetaLaunchError, assertCategoryAllowed, draftMeta, goLiveMeta, ownerTierOf, validateMeta } from "./launchMeta.js";

// Database side of the internal-account approval step (pure rules in
// approval.ts, which reuses the upload-review state machine).

type CampaignRow = typeof campaigns.$inferSelect;

async function reload(id: string): Promise<CampaignRow> {
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  return row!;
}

/** Internal viewer: validate server-side, then wait for an admin. Creates nothing at Meta. */
export async function requestMetaApproval(campaign: CampaignRow): Promise<CampaignRow> {
  const onMeta = campaign.metaStatus !== null && campaign.metaStatus !== "failed";
  const t = requestTransition((campaign.metaApprovalStatus ?? null) as MetaApprovalStatus | null, onMeta);
  if (!t.ok) throw new MetaLaunchError(t.error);

  // An allowlisted customer on an excluded business type gets the plain 403
  // category_not_available (with its reason), not a generic validation list.
  if ((await ownerTierOf(campaign.userId)) === "allowlisted") await assertCategoryAllowed(campaign);

  const check = await validateMeta(campaign);
  if (!check.ok) {
    const detail = [...check.issues.map((i) => i.detail), check.metaDetail].filter(Boolean).join(" ");
    throw new MetaLaunchError("meta_validation_failed", detail || "This ad can't be sent for approval yet.", 409, {
      issues: check.issues,
    });
  }

  const [row] = await db
    .update(campaigns)
    .set({
      metaApprovalStatus: "pending_approval",
      metaApprovalReason: null,
      metaApprovalRequestedAt: new Date(),
      metaApprovalReviewedBy: null,
      metaApprovalReviewedAt: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(campaigns.id, campaign.id),
        or(isNull(campaigns.metaApprovalStatus), eq(campaigns.metaApprovalStatus, "rejected")),
      ),
    )
    .returning();
  if (!row) throw new MetaLaunchError("already_pending");
  return row;
}

export type ApprovalInput = { decision: "approve"; goLive: boolean } | { decision: "reject"; reason: string };

/**
 * Admin decision. Approve creates the PAUSED draft, and goes live only when
 * the admin sent the explicit goLive flag. If the draft fails the approval
 * stands, and approving again retries the draft (nothing is duplicated:
 * draftMeta resumes from saved ids).
 */
export async function decideMetaApproval(campaign: CampaignRow, adminId: string, input: ApprovalInput): Promise<CampaignRow> {
  const current = (campaign.metaApprovalStatus ?? null) as MetaApprovalStatus | null;
  const retry = input.decision === "approve" && current === "approved" && !campaign.metaAdId;
  if (!retry) {
    const t = decisionTransition(current, input.decision === "approve" ? { decision: "approve" } : { decision: "reject", reason: input.reason });
    if (!t.ok) throw new MetaLaunchError(t.error, undefined, t.error === "reason_required" ? 400 : 409);
    const [row] = await db
      .update(campaigns)
      .set({
        metaApprovalStatus: t.next,
        metaApprovalReason: t.reason,
        metaApprovalReviewedBy: adminId,
        metaApprovalReviewedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(campaigns.id, campaign.id), eq(campaigns.metaApprovalStatus, "pending_approval")))
      .returning();
    if (!row) throw new MetaLaunchError("already_reviewed");
    if (t.next === "rejected") return row;
    campaign = row;
  }
  let drafted = await draftMeta(campaign);
  if (input.decision === "approve" && input.goLive) drafted = await goLiveMeta(drafted);
  return reload(drafted.id);
}
