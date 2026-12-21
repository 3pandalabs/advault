import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { campaigns, creatives, users } from "../../db/schema.js";
import { getObjectBytes } from "../../plugins/r2.js";
import { runEndDate } from "../pricing/index.js";
import {
  MetaAdsApiError,
  metaGet,
  metaPost,
  metaUploadVideo,
  metaVideoState,
} from "./client.js";
import { assertWithinAccountCap, resolveMetaConfig } from "./accounts.js";
import { metaAdsMode, type MetaAdsConfig } from "./env.js";
import { MetaLaunchError, friendlyMetaError } from "./errors.js";
import { brandingLineEnabled, categoryPolicy, metaBudgetLimits, metaDailyMinor, metaOwnerTier, type OwnerTier } from "./policy.js";
import {
  META_ISSUE_DETAIL,
  buildMetaPlan,
  metaPlanIssues,
  type MetaPlan,
  type MetaPlanInput,
  type MetaPlanIssue,
} from "./plan.js";

// The only module that creates or changes anything at Meta. Everything is
// created PAUSED; activate() is a separate call behind its own route and an
// explicit confirm. Spend here is INTERNAL: no wallet, no plan billing.

type CampaignRow = typeof campaigns.$inferSelect;

export type MetaStatus = "drafting" | "paused" | "live" | "failed";

export { MetaLaunchError };

/** admin | internal | customer, from the campaign OWNER (not the caller). */
export async function ownerTierOf(userId: string): Promise<OwnerTier> {
  const [o] = await db
    .select({ role: users.role, isInternal: users.isInternal, metaAdsEnabled: users.metaAdsEnabled })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return o ? metaOwnerTier(o, metaAdsMode()) : "customer";
}

/** Category policy for a campaign: owner tier + its category + before/after photos. */
export async function campaignCategoryPolicy(campaign: CampaignRow) {
  return categoryPolicy(await ownerTierOf(campaign.userId), campaign.businessCategory, {
    hasBeforeAfter: (campaign.beforeAfter?.length ?? 0) > 0,
  });
}

/** Throws unless the campaign's owner may use Meta and its category is allowed. */
export async function assertCategoryAllowed(campaign: CampaignRow): Promise<void> {
  const p = await campaignCategoryPolicy(campaign);
  if (!p.ok) throw new MetaLaunchError(p.code, p.detail, 403, p.reason ? { reason: p.reason } : undefined);
}

export type IssueBody = { code: string; detail: string };

export function issuesBody(issues: MetaPlanIssue[]): IssueBody[] {
  return issues.map((code) => ({ code, detail: META_ISSUE_DETAIL[code] }));
}

type ScriptShape = { hook?: unknown; body?: unknown };

function copyFromScript(script: unknown): { headline: string | null; message: string | null } {
  const s = (script ?? {}) as ScriptShape;
  const hook = typeof s.hook === "string" ? s.hook.trim() : "";
  const body = typeof s.body === "string" ? s.body.trim() : "";
  return { headline: null, message: [hook, body].filter(Boolean).join(" ") || null };
}

type ReadyCreative = Pick<typeof creatives.$inferSelect, "id" | "aspectRatio" | "videoKey" | "metaVideoId" | "script">;

/** The creative that goes to Meta: a ready 9:16 if there is one (Reels/Stories), else the first. */
export async function pickMetaCreative(campaignId: string): Promise<ReadyCreative | null> {
  const rows = await db
    .select({
      id: creatives.id,
      aspectRatio: creatives.aspectRatio,
      videoKey: creatives.videoKey,
      metaVideoId: creatives.metaVideoId,
      script: creatives.script,
    })
    .from(creatives)
    .where(and(eq(creatives.campaignId, campaignId), eq(creatives.renderStatus, "ready")));
  const withVideo = rows.filter((r) => r.videoKey);
  return withVideo.find((r) => r.aspectRatio === "9:16") ?? withVideo[0] ?? null;
}

export function planInputFor(c: CampaignRow, cfg: MetaAdsConfig, script: unknown, today = new Date()): MetaPlanInput {
  const copy = copyFromScript(script);
  const start = today.toISOString().slice(0, 10);
  const endsOn = c.endsOn ?? (c.runDays ? runEndDate(start, c.runDays as 7 | 14) : null);
  return {
    campaignId: c.id,
    name: c.name,
    businessName: c.businessName,
    businessCategory: c.businessCategory,
    callToAction: c.callToAction,
    landingUrl: c.landingUrl,
    targetZipCodes: c.targetZipCodes,
    targetAddress: c.targetAddress,
    radiusMiles: c.radiusMiles,
    audienceFilters: c.audienceFilters,
    dailyBudgetCents: metaDailyMinor(c),
    currencyCode: c.currencyCode,
    endsOn,
    headline: copy.headline,
    message: copy.message,
    pageId: cfg.pageId,
    instagramActorId: cfg.instagramActorId,
    apiVersion: cfg.apiVersion,
    budgetLimits: metaBudgetLimits(),
    brandingLine: brandingLineEnabled(),
  };
}

function mapMetaError(e: unknown): never {
  if (e instanceof MetaAdsApiError) {
    // Plain language only: Meta's own text stays in the server log.
    const f = friendlyMetaError(e);
    console.log(JSON.stringify({ job: "meta-ads", msg: "meta api error", kind: f.kind, code: e.code, subcode: e.subcode, detail: e.message.slice(0, 300) }));
    throw new MetaLaunchError("meta_api_error", f.message, 502, { reason: f.kind });
  }
  throw e;
}

export type ValidateResult = {
  ok: boolean;
  issues: IssueBody[];
  housing: boolean;
  account?: { currency: string | null; accountStatus: number | null };
  payload?: { campaign: Record<string, unknown>; adSet: Record<string, unknown>; finalUrl: string };
  hasVideo: boolean;
  metaCheck: "passed" | "skipped" | "failed";
  metaDetail?: string;
};

/**
 * Dry run. Creates NOTHING at Meta: the payloads are built and checked
 * locally, the account is read, and the campaign payload goes through Meta's
 * validate_only. (The ad set and ad need a real campaign id, so they can only
 * be checked locally until the draft is created.)
 */
export async function validateMeta(campaign: CampaignRow): Promise<ValidateResult> {
  const tierPolicy = await campaignCategoryPolicy(campaign);
  const resolvedTry = await resolveMetaConfig(campaign, "preview").then(
    (r) => ({ r }),
    (e: unknown) => ({ e }),
  );
  if ("e" in resolvedTry && !(resolvedTry.e instanceof MetaLaunchError)) throw resolvedTry.e;
  const cfg: MetaAdsConfig =
    "r" in resolvedTry
      ? resolvedTry.r.config
      : { accessToken: "", adAccountId: "", pageId: "", instagramActorId: null, apiVersion: "v21.0" };
  const creative = await pickMetaCreative(campaign.id);
  const input = planInputFor(campaign, cfg, creative?.script);
  const issues = metaPlanIssues(input);
  const plan = buildMetaPlan(input);
  const result: ValidateResult = {
    ok: false,
    issues: issuesBody(issues),
    housing: plan.housing,
    payload: { campaign: plan.campaign, adSet: plan.adSet, finalUrl: plan.finalUrl },
    hasVideo: !!creative,
    metaCheck: "skipped",
  };
  if (!creative) {
    result.issues.push({ code: "no_ready_creatives", detail: "There is no rendered video to send." });
  }
  if (!tierPolicy.ok) result.issues.push({ code: tierPolicy.code, detail: tierPolicy.detail });
  if ("e" in resolvedTry) {
    const e = resolvedTry.e as MetaLaunchError;
    result.issues.push({ code: e.code, detail: e.detail ?? "No ad account is available for this ad." });
  } else {
    try {
      await assertWithinAccountCap(campaign, resolvedTry.r.account);
    } catch (e) {
      if (!(e instanceof MetaLaunchError)) throw e;
      result.issues.push({ code: e.code, detail: e.detail ?? "The ad account is full." });
    }
  }
  if (result.issues.length > 0) return result;

  try {
    const acct = await metaGet(cfg, `act_${cfg.adAccountId}`, { fields: "currency,account_status" });
    result.account = {
      currency: typeof acct.currency === "string" ? acct.currency : null,
      accountStatus: typeof acct.account_status === "number" ? acct.account_status : null,
    };
    if (result.account.currency && result.account.currency !== campaign.currencyCode) {
      result.issues.push({
        code: "currency_unsupported",
        detail: `This campaign's budget is in ${campaign.currencyCode} but the Meta ad account bills in ${result.account.currency}.`,
      });
      return result;
    }
    if (result.account.accountStatus !== null && result.account.accountStatus !== 1) {
      result.issues.push({
        code: "ad_account_not_active",
        detail: "The Meta ad account is not active (check Business Manager).",
      });
      return result;
    }
    await metaPost(cfg, `act_${cfg.adAccountId}/campaigns`, plan.campaign, { validateOnly: true });
    result.metaCheck = "passed";
    result.ok = true;
  } catch (e) {
    result.metaCheck = "failed";
    result.metaDetail = e instanceof MetaAdsApiError ? friendlyMetaError(e).message : "Meta check failed";
    if (!(e instanceof MetaAdsApiError)) throw e;
  }
  return result;
}

async function setStatus(id: string, patch: Partial<typeof campaigns.$inferInsert>) {
  await db.update(campaigns).set({ ...patch, updatedAt: new Date() }).where(eq(campaigns.id, id));
}

const READY_WAIT_MS = Number(process.env.META_VIDEO_WAIT_MS ?? 45_000);
const READY_POLL_MS = Number(process.env.META_VIDEO_POLL_MS ?? 3_000);

/**
 * Create the paused campaign, ad set, creative and ad. Idempotent: refused
 * once an ad exists; after a failure it RESUMES from the ids already saved
 * rather than creating duplicates. Uploads the creative's MP4 once and caches
 * the Meta video id on the creative.
 */
export async function draftMeta(campaign: CampaignRow): Promise<CampaignRow> {
  await assertCategoryAllowed(campaign);
  const { config: cfg, account } = await resolveMetaConfig(
    campaign,
    campaign.metaAdAccountId || campaign.metaCampaignId ? "use" : "assign",
  );
  await assertWithinAccountCap(campaign, account);
  if (campaign.metaAdId) throw new MetaLaunchError("meta_already_drafted");
  // A draft that died mid-way (process restart) is resumable after 10 minutes.
  const stale = Date.now() - new Date(campaign.updatedAt).getTime() > 10 * 60_000;
  if (campaign.metaStatus === "drafting" && !stale) throw new MetaLaunchError("meta_draft_in_progress");
  if (campaign.metaCampaignId && campaign.metaStatus !== "failed" && campaign.metaStatus !== "drafting") {
    throw new MetaLaunchError("meta_already_drafted");
  }
  const creative = await pickMetaCreative(campaign.id);
  if (!creative) throw new MetaLaunchError("no_ready_creatives");

  const input = planInputFor(campaign, cfg, creative.script);
  const issues = metaPlanIssues(input);
  if (issues.length > 0) {
    throw new MetaLaunchError("meta_validation_failed", issues.map((i) => META_ISSUE_DETAIL[i]).join(" "), 409, {
      issues: issuesBody(issues),
    });
  }
  const plan: MetaPlan = buildMetaPlan(input);
  const acct = `act_${cfg.adAccountId}`;

  await setStatus(campaign.id, { metaStatus: "drafting", metaError: null });
  let ids = {
    campaign: campaign.metaCampaignId,
    adSet: campaign.metaAdSetId,
    creative: campaign.metaAdCreativeId,
  };
  try {
    // 1. Video (cached on the creative).
    let videoId = creative.metaVideoId;
    if (!videoId) {
      const bytes = await getObjectBytes(creative.videoKey!);
      videoId = await metaUploadVideo(cfg, cfg.adAccountId, bytes, `${campaign.name} ${creative.aspectRatio}`);
      await db.update(creatives).set({ metaVideoId: videoId }).where(eq(creatives.id, creative.id));
    }
    // 2. Wait for Meta to finish processing it (bounded; retry the draft if it
    // is still processing: the video id is cached, nothing is re-uploaded).
    const deadline = Date.now() + READY_WAIT_MS;
    let video = await metaVideoState(cfg, videoId);
    while (video.state === "processing" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, READY_POLL_MS));
      video = await metaVideoState(cfg, videoId);
    }
    if (video.state === "error") throw new MetaLaunchError("meta_video_failed", "Meta could not process the video.", 502);
    if (video.state === "processing") {
      throw new MetaLaunchError("meta_video_processing", "Meta is still processing the video. Try again in a minute.", 202);
    }

    // 3. Paused objects, each id saved as soon as it exists.
    if (!ids.campaign) {
      ids.campaign = String((await metaPost(cfg, `${acct}/campaigns`, plan.campaign)).id);
      await setStatus(campaign.id, { metaCampaignId: ids.campaign });
    }
    if (!ids.adSet) {
      ids.adSet = String(
        (await metaPost(cfg, `${acct}/adsets`, { ...plan.adSet, campaign_id: ids.campaign })).id,
      );
      await setStatus(campaign.id, { metaAdSetId: ids.adSet });
    }
    if (!ids.creative) {
      ids.creative = String(
        (await metaPost(cfg, `${acct}/adcreatives`, plan.buildCreative({ videoId, thumbnailUrl: video.thumbnailUrl })))
          .id,
      );
      await setStatus(campaign.id, { metaAdCreativeId: ids.creative });
    }
    const adId = String(
      (await metaPost(cfg, `${acct}/ads`, plan.buildAd({ adSetId: ids.adSet, creativeId: ids.creative }))).id,
    );
    await setStatus(campaign.id, { metaAdId: adId, metaStatus: "paused", metaError: null, metaDraftedAt: new Date() });
  } catch (e) {
    const code = e instanceof MetaLaunchError ? e.code : "meta_api_error";
    const message =
      e instanceof MetaAdsApiError ? friendlyMetaError(e).message : e instanceof MetaLaunchError ? (e.detail ?? e.code) : "unexpected error";
    // A still-processing video is not a failure: leave the row retryable.
    await setStatus(campaign.id, {
      metaStatus: ids.campaign || code !== "meta_video_processing" ? "failed" : null,
      metaError: `${code}: ${message}`.slice(0, 500),
    });
    if (e instanceof MetaLaunchError) throw e;
    return mapMetaError(e);
  }
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, campaign.id));
  return row!;
}

async function setObjectStatus(cfg: MetaAdsConfig, id: string, status: "ACTIVE" | "PAUSED") {
  await metaPost(cfg, id, { status });
}

/** Activate a drafted campaign. Caller has checked the explicit confirm. */
export async function goLiveMeta(campaign: CampaignRow): Promise<CampaignRow> {
  if (!campaign.metaCampaignId || !campaign.metaAdSetId || !campaign.metaAdId) {
    throw new MetaLaunchError("meta_not_drafted");
  }
  if (campaign.metaStatus === "live") throw new MetaLaunchError("meta_already_live");
  if (campaign.metaStatus !== "paused") throw new MetaLaunchError("meta_not_drafted");

  await assertCategoryAllowed(campaign);
  const { config: cfg, account } = await resolveMetaConfig(campaign, "use");
  await assertWithinAccountCap(campaign, account);
  // Re-validate: the row may have been edited since the draft.
  const creative = await pickMetaCreative(campaign.id);
  const issues = metaPlanIssues(planInputFor(campaign, cfg, creative?.script));
  if (issues.length > 0) {
    throw new MetaLaunchError("meta_validation_failed", issues.map((i) => META_ISSUE_DETAIL[i]).join(" "), 409, {
      issues: issuesBody(issues),
    });
  }
  try {
    await setObjectStatus(cfg, campaign.metaAdId, "ACTIVE");
    await setObjectStatus(cfg, campaign.metaAdSetId, "ACTIVE");
    await setObjectStatus(cfg, campaign.metaCampaignId, "ACTIVE");
  } catch (e) {
    return mapMetaError(e);
  }
  await setStatus(campaign.id, { metaStatus: "live", metaLaunchedAt: new Date(), metaError: null });
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, campaign.id));
  return row!;
}

export async function pauseMeta(campaign: CampaignRow): Promise<CampaignRow> {
  if (!campaign.metaCampaignId) throw new MetaLaunchError("meta_not_drafted");
  const { config: cfg } = await resolveMetaConfig(campaign, "pause");
  try {
    await setObjectStatus(cfg, campaign.metaCampaignId, "PAUSED");
  } catch (e) {
    return mapMetaError(e);
  }
  await setStatus(campaign.id, { metaStatus: "paused" });
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, campaign.id));
  return row!;
}
