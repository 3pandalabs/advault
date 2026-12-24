import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { markUserDeleted } from "../auth/deleted.js";
import { hashSecret } from "../auth/password.js";
import { db } from "../db/index.js";
import {
  adAccounts,
  adAttestations,
  assets,
  offerChanges,
  whatsappMessages,
  campaigns,
  leads,
  passwordResetTokens,
  referralPartners,
  sessions,
  subscriptions,
  termsAcceptances,
  users,
  wallets,
  youtubeChannels,
} from "../db/schema.js";
import { deleteObject } from "../plugins/r2.js";
import { isMccConfigured, mccAccessToken, pauseCampaign } from "./googleAds/mcc.js";
import { endStripePlansNow } from "./planBilling/index.js";
import { notifyOps } from "./ops/notify.js";

// Self-service account deletion (api/ROUTES.md "Account deletion"). Google
// Play requires an in-app way to delete an account.
//
// The user row is anonymised rather than deleted: payments, purchases,
// invoices, campaigns and the wallet ledger cascade from it, and those are the
// financial records we have to keep. What goes:
//   - sign-in: email → a tombstone address, password → an unusable hash, every
//     session deleted (refresh fails at once; access tokens are refused by
//     requireAuth (auth/deleted.ts) and expire within 15 minutes anyway);
//   - profile: name, business name, category, phone;
//   - Google grants: YouTube channel rows and brought-your-own Google Ads rows
//     (with their encrypted refresh tokens). AdVault-managed accounts stay:
//     they are our MCC's children and carry our Mercury card;
//   - uploaded photos and logos: rows and R2 objects;
//   - the IP address and user agent on their ad_attestations and
//     terms_acceptances rows (lib/compliance). The rows themselves STAY: they
//     are the record of what the client confirmed about their ads, and both
//     tables are append-only (a trigger allows exactly this one UPDATE:
//     blanking ip_address / user_agent, nothing else).
// Live campaigns are paused at Google first, the plan is cancelled
// immediately, and ops get one alert listing the manual clean-up (Mercury
// card, any wallet refund, any campaign Google refused to pause).

export const DELETED_NAME = "Deleted user";

export function tombstoneEmail(userId: string): string {
  // .invalid is a reserved TLD, so the address can never receive mail, and it
  // is unique per user so the users.email unique index stays satisfied.
  return `deleted+${userId}@advault.invalid`;
}

export type DeletionPreview = {
  liveCampaigns: number;
  activePlan: boolean;
  walletBalanceMinor: number;
  currencyCode: string;
};

/** What deleting would do, for the confirmation screen. */
export async function deletionPreview(userId: string): Promise<DeletionPreview> {
  const [[live], [plan], [wallet], [user]] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(campaigns)
      .where(and(eq(campaigns.userId, userId), eq(campaigns.status, "live"))),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(subscriptions)
      .where(and(eq(subscriptions.userId, userId), inArray(subscriptions.status, ["pending", "active", "past_due"]))),
    db.select({ balanceMinor: wallets.balanceMinor }).from(wallets).where(eq(wallets.userId, userId)).limit(1),
    db.select({ currencyCode: users.currencyCode }).from(users).where(eq(users.id, userId)).limit(1),
  ]);
  return {
    liveCampaigns: live?.n ?? 0,
    activePlan: (plan?.n ?? 0) > 0,
    walletBalanceMinor: wallet?.balanceMinor ?? 0,
    currencyCode: user?.currencyCode ?? "USD",
  };
}

export type DeleteResult = { ok: true } | { ok: false; reason: "already_deleted" };

export async function deleteAccount(userId: string): Promise<DeleteResult> {
  const [before] = await db
    .select({ email: users.email, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!before || before.deletedAt) return { ok: false, reason: "already_deleted" };

  // 1. Stop the spend first, outside the transaction (network calls). Best
  // effort, like the offer-expiry sweep: a campaign Google won't pause is
  // still flipped to paused locally and named in the ops alert.
  const live = await db
    .select({
      id: campaigns.id,
      businessName: campaigns.businessName,
      customerId: campaigns.googleCustomerId,
      resourceName: campaigns.googleCampaignResourceName,
    })
    .from(campaigns)
    .where(and(eq(campaigns.userId, userId), eq(campaigns.status, "live")));
  const notPaused: string[] = [];
  if (live.length) {
    const token = isMccConfigured() ? await mccAccessToken().catch(() => null) : null;
    for (const c of live) {
      try {
        if (!token || !c.customerId || !c.resourceName) throw new Error("no Google access");
        await pauseCampaign({ accessToken: token, customerId: c.customerId, campaignResourceName: c.resourceName });
      } catch {
        notPaused.push(`${c.businessName} (${c.customerId ?? "no customer id"})`);
      }
    }
  }

  const unusableHash = await hashSecret(randomBytes(32).toString("hex"));
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const locked = await tx.execute(sql`select deleted_at, email from users where id = ${userId} for update`);
    const row = locked.rows[0] as { deleted_at: Date | null; email: string | null } | undefined;
    if (!row || row.deleted_at) return null;
    const oldEmail = row.email?.toLowerCase() ?? null;

    await tx
      .update(campaigns)
      .set({ status: "paused", updatedAt: now })
      .where(and(eq(campaigns.userId, userId), eq(campaigns.status, "live")));
    await tx
      .update(subscriptions)
      .set({ status: "canceled", canceledAt: now, cancelAtPeriodEnd: false, updatedAt: now })
      .where(and(eq(subscriptions.userId, userId), inArray(subscriptions.status, ["pending", "active", "past_due"])));

    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await tx.delete(passwordResetTokens).where(eq(passwordResetTokens.userId, userId));
    await tx.delete(youtubeChannels).where(eq(youtubeChannels.userId, userId));
    await tx.delete(adAccounts).where(and(eq(adAccounts.userId, userId), eq(adAccounts.isManaged, false)));
    const managed = await tx
      .select({ customerId: adAccounts.customerId })
      .from(adAccounts)
      .where(and(eq(adAccounts.userId, userId), eq(adAccounts.isManaged, true)));
    await tx.update(adAttestations).set({ ipAddress: null, userAgent: null }).where(eq(adAttestations.userId, userId));
    await tx.update(termsAcceptances).set({ ipAddress: null, userAgent: null }).where(eq(termsAcceptances.userId, userId));
    // WhatsApp transcript (phone, what they typed, voice-note transcripts;
    // 0047) and any offer change not yet at Google (lib/offerSwap).
    await tx.delete(whatsappMessages).where(eq(whatsappMessages.userId, userId));
    // Referral program (0052): the partner's PayPal/Wise email. The code and
    // commission rows stay (financial records); unpaid commissions of a deleted
    // partner are simply never paid (recordCommission skips deleted partners).
    await tx.update(referralPartners).set({ payoutEmail: null, updatedAt: now }).where(eq(referralPartners.userId, userId));
    // Leads from their SiteVault site (lib/leads): their customers' names,
    // phones, emails, messages and photo links. Also any lead stored before an
    // owner was matched, under the email being anonymised.
    await tx.delete(leads).where(eq(leads.userId, userId));
    if (oldEmail) await tx.delete(leads).where(and(isNull(leads.userId), eq(leads.ownerEmail, oldEmail)));
    await tx
      .update(offerChanges)
      .set({ status: "cancelled", updatedAt: now })
      .where(and(eq(offerChanges.userId, userId), inArray(offerChanges.status, ["rendering", "preview", "awaiting_payment"])));
    const gone = await tx.delete(assets).where(eq(assets.userId, userId)).returning({ key: assets.r2Key });
    const [wallet] = await tx
      .select({ balanceMinor: wallets.balanceMinor, currencyCode: wallets.currencyCode })
      .from(wallets)
      .where(eq(wallets.userId, userId))
      .limit(1);

    await tx
      .update(users)
      .set({
        email: tombstoneEmail(userId),
        passwordHash: unusableHash,
        displayName: DELETED_NAME,
        businessName: null,
        businessCategory: null,
        phone: null,
        whatsappOptInAt: null,
        // Ambassador program (0061): the hashed device / network go with the account.
        deviceHash: null,
        signupNetHash: null,
        deletedAt: now,
      })
      .where(and(eq(users.id, userId), isNull(users.deletedAt)));

    return { keys: gone.map((g) => g.key), managed, wallet };
  });
  if (!result) return { ok: false, reason: "already_deleted" };
  markUserDeleted(userId);

  // 2. After commit: object deletes and the ops alert never undo the deletion.
  await Promise.all(result.keys.map((k) => deleteObject(k).catch(() => undefined)));
  // The plan row is cancelled above; end it at Stripe too, or the card keeps
  // being charged for a deleted account (never done before 2026-11-19).
  await endStripePlansNow(userId).catch(() => undefined);

  const lines = [`User ${userId} (was ${before.email}) deleted their account.`];
  if (result.managed.length) {
    lines.push(
      `Managed Google Ads account(s) ${result.managed.map((m) => m.customerId ?? "pending").join(", ")}: freeze or cancel their Mercury card.`,
    );
  }
  if (result.wallet && result.wallet.balanceMinor > 0) {
    lines.push(`Refund wallet balance ${(result.wallet.balanceMinor / 100).toFixed(2)} ${result.wallet.currencyCode}.`);
  }
  if (notPaused.length) lines.push(`PAUSE BY HAND, Google refused: ${notPaused.join("; ")}.`);
  lines.push("Their videos on AdVault's YouTube channel stay up until removed.");
  await notifyOps({
    title: "AdVault account deleted",
    message: lines.join("\n"),
    priority: notPaused.length || (result.wallet?.balanceMinor ?? 0) > 0 ? 4 : 3,
    tags: ["wastebasket"],
  });

  return { ok: true };
}
