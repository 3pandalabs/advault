import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { campaigns, creatives, users } from "../../db/schema.js";
import { needsSpendApproval } from "./policy.js";

/** Is this campaign under the money lock (policy.ts)? Reads the owner and the linked video. */
export async function isSpendLocked(c: {
  id: string;
  userId: string;
  targetCountries: readonly string[] | null;
  spendApprovalStatus: string | null;
}): Promise<boolean> {
  const [[owner], [linked]] = await Promise.all([
    db.select({ isInternal: users.isInternal }).from(users).where(eq(users.id, c.userId)).limit(1),
    db
      .select({ id: creatives.id })
      .from(creatives)
      .where(and(eq(creatives.campaignId, c.id), eq(creatives.youtubeChannelSource, "external")))
      .limit(1),
  ]);
  return needsSpendApproval({ ...c, ownerInternal: owner?.isInternal === true, hasLinkedVideo: Boolean(linked) });
}

/**
 * May a paused ad be switched back on? A locked ad only if Google holds its
 * approved total. One launched before the lock existed has an open-ended daily
 * budget, so it stays off: make a new campaign with an approved total.
 */
export async function mayRestart(campaignId: string): Promise<boolean> {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  return Boolean(c) && (c!.spendCapMinor !== null || !(await isSpendLocked(c!)));
}
