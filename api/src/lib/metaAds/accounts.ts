import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { campaigns, metaAdAccounts } from "../../db/schema.js";
import { pickAccount, fitsCap, type AccountStatus, type AllocCandidate } from "./accountsPolicy.js";
import { envAdAccountId, metaBaseConfig, type MetaAdsConfig } from "./env.js";
import { MetaLaunchError } from "./errors.js";
import { defaultAccountCapCents, metaDailyMinor } from "./policy.js";

// The Meta ad account pool. Empty table = the single env account
// (META_ADS_AD_ACCOUNT_ID), so behaviour before the pool is unchanged. The
// system-user token always comes from env; only the account (and optionally
// the Page / Instagram account) differ per campaign.

type CampaignRow = typeof campaigns.$inferSelect;

export type PoolAccount = {
  adAccountId: string;
  pageId: string | null;
  instagramActorId: string | null;
  status: AccountStatus;
  dailySpendCapCents: number;
  notes: string | null;
  source: "pool" | "env";
};

function envAccount(): PoolAccount | null {
  const id = envAdAccountId();
  if (!id) return null;
  return { adAccountId: id, pageId: null, instagramActorId: null, status: "active", dailySpendCapCents: defaultAccountCapCents(), notes: null, source: "env" };
}

export async function listPool(): Promise<PoolAccount[]> {
  const rows = await db.select().from(metaAdAccounts).orderBy(metaAdAccounts.createdAt);
  if (rows.length === 0) {
    const e = envAccount();
    return e ? [e] : [];
  }
  return rows.map((r) => ({
    adAccountId: r.adAccountId,
    pageId: r.pageId,
    instagramActorId: r.instagramActorId,
    status: r.status,
    dailySpendCapCents: r.dailySpendCapCents,
    notes: r.notes,
    source: "pool" as const,
  }));
}

/** A pool row, or the env account when it is the one asked for (and not in the pool). */
export async function loadAccount(adAccountId: string): Promise<PoolAccount | null> {
  const [row] = await db.select().from(metaAdAccounts).where(eq(metaAdAccounts.adAccountId, adAccountId)).limit(1);
  if (row) {
    return { adAccountId: row.adAccountId, pageId: row.pageId, instagramActorId: row.instagramActorId, status: row.status, dailySpendCapCents: row.dailySpendCapCents, notes: row.notes, source: "pool" };
  }
  const e = envAccount();
  return e && e.adAccountId === adAccountId ? e : null;
}

/**
 * Daily budget already counted against each account: campaigns that are live
 * or being created. A campaign with no assignment but Meta objects belongs to
 * the env account (it predates the pool).
 */
export async function accountUsage(excludeCampaignId?: string): Promise<Map<string, number>> {
  const env = envAdAccountId();
  const rows = await db
    .select({
      acct: sql<string>`coalesce(${campaigns.metaAdAccountId}, ${env})`,
      cents: sql<number>`coalesce(sum(coalesce(${campaigns.metaDailyBudgetCents}, ${campaigns.dailyBudgetCents})), 0)::int`,
    })
    .from(campaigns)
    .where(
      and(
        inArray(campaigns.metaStatus, ["live", "drafting"]),
        excludeCampaignId ? ne(campaigns.id, excludeCampaignId) : undefined,
      ),
    )
    .groupBy(sql`1`);
  return new Map(rows.map((r) => [r.acct, Number(r.cents)]));
}

export type ResolveMode =
  | "use" // the campaign's own account; must be active (draft, go-live)
  | "pause" // the campaign's own account whatever its status (pausing is always safe)
  | "preview" // allocate without saving (validate)
  | "assign"; // allocate and save (draft)

export type Resolved = { config: MetaAdsConfig; account: PoolAccount };

/** What this campaign's Meta calls must use: token from env, account/page from the pool. */
export async function resolveMetaConfig(campaign: CampaignRow, mode: ResolveMode): Promise<Resolved> {
  const base = metaBaseConfig();
  if (!base) throw new MetaLaunchError("meta_ads_not_configured", undefined, 503);

  const assigned = campaign.metaAdAccountId ?? (campaign.metaCampaignId ? envAdAccountId() || null : null);
  let account: PoolAccount | null = null;

  if (assigned) {
    account = await loadAccount(assigned);
    if (!account) throw new MetaLaunchError("meta_account_missing", "This ad's ad account is no longer set up. Ask an AdVault admin.", 409);
    if (mode !== "pause" && account.status !== "active") {
      throw new MetaLaunchError("meta_account_unavailable", `The ad account for this ad is ${account.status}. An AdVault admin needs to look at it.`, 409);
    }
  } else if (mode === "pause") {
    throw new MetaLaunchError("meta_not_drafted");
  } else if (mode === "use") {
    throw new MetaLaunchError("meta_account_missing", "This ad's ad account is no longer set up. Ask an AdVault admin.", 409);
  } else {
    const pool = await listPool();
    const usage = await accountUsage(campaign.id);
    const candidates: AllocCandidate[] = pool.map((a) => ({
      adAccountId: a.adAccountId,
      status: a.status,
      capCents: a.dailySpendCapCents,
      usedCents: usage.get(a.adAccountId) ?? 0,
    }));
    const picked = pickAccount(candidates, metaDailyMinor(campaign));
    if (!picked) {
      if (pool.length === 0) throw new MetaLaunchError("meta_ads_not_configured", undefined, 503);
      throw new MetaLaunchError(
        "meta_no_account_available",
        "There is no ad account with room for this daily budget right now. An AdVault admin needs to add or free up capacity.",
        409,
      );
    }
    account = pool.find((a) => a.adAccountId === picked.adAccountId)!;
    if (mode === "assign") {
      await db.update(campaigns).set({ metaAdAccountId: account.adAccountId, updatedAt: new Date() }).where(eq(campaigns.id, campaign.id));
    }
  }

  return {
    account,
    config: {
      ...base,
      adAccountId: account.adAccountId,
      pageId: account.pageId ?? base.pageId,
      instagramActorId: account.instagramActorId ?? base.instagramActorId,
    },
  };
}

/** Per-account daily cap check at create and go-live. */
export async function assertWithinAccountCap(campaign: CampaignRow, account: PoolAccount): Promise<void> {
  const usage = await accountUsage(campaign.id);
  const used = usage.get(account.adAccountId) ?? 0;
  if (!fitsCap({ capCents: account.dailySpendCapCents, usedCents: used }, metaDailyMinor(campaign))) {
    throw new MetaLaunchError(
      "meta_account_cap_reached",
      "The ad account is at its daily spending limit, so this ad can't go on yet. An AdVault admin can raise the limit or add another account.",
      409,
    );
  }
}
