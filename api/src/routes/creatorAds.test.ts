// "AdVault for content creators", part 1: a whole country as the area, and an
// ad from a video already on YouTube. Part 2: the money lock (an approved,
// fixed total that Google holds) and no plan fee for our own accounts. Fastify against PGlite (every
// drizzle/*.sql applied); Google, YouTube, R2 and ntfy stubbed, nothing paid.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { ATTESTATION_VERSION, TERMS_VERSION } from "../lib/compliance/texts.js";

const ATTEST = { accuracy: true, media: true, version: ATTESTATION_VERSION };
const VIDEO = "vGyGP4iIcho";

const holder = vi.hoisted(() => {
  const dummy: Record<string, string> = {
    DATABASE_URL: "postgres://unused@localhost/unused",
    JWT_SECRET: "test-jwt-secret-test-jwt-secret-0000",
    R2_ACCOUNT_ID: "x",
    R2_ACCESS_KEY_ID: "x",
    R2_SECRET_ACCESS_KEY: "x",
    R2_BUCKET: "x",
    R2_ENDPOINT: "https://r2.invalid",
    TOKEN_ENCRYPTION_KEY: "0".repeat(64),
  };
  for (const [k, v] of Object.entries(dummy)) process.env[k] ??= v;
  delete process.env.CREATOR_ADS;
  delete process.env.OWN_VIDEO_UPLOADS;
  delete process.env.STRIPE_SECRET_KEY;
  return {
    db: null as unknown,
    launch: vi.fn(async (_ctx: unknown, _plan: unknown, opts?: { validateOnly?: boolean }) =>
      opts?.validateOnly
        ? null
        : { budgetResourceName: "b/1", campaignResourceName: "c/1", adGroupResourceName: "g/1", audienceResourceName: null, adResourceName: "ad/1" },
    ),
    enable: vi.fn(async (_a: unknown) => undefined),
    zips: vi.fn(async () => ["geoTargetConstants/9001"]),
    check: vi.fn(),
    setPrivate: vi.fn(async () => ({ ok: true })),
    ops: vi.fn(async (_m: { message: string }) => undefined),
  };
});

vi.mock("../db/index.js", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("../auth/plugin.js", () => {
  const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
    const id = req.headers["x-test-user"];
    if (typeof id !== "string") return reply.code(401).send({ error: "unauthorized" });
    (req as FastifyRequest & { userId?: string }).userId = id;
    req.userRole = req.headers["x-test-role"] === "admin" ? "admin" : "advertiser";
  };
  return { requireAuth, requireAdmin: requireAuth };
});
vi.mock("../auth/adminAccess.js", () => ({
  requireAdminOrAnalyticsToken: async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.headers["x-test-role"] !== "admin") return reply.code(403).send({ error: "admin_role_required" });
    (req as FastifyRequest & { userId?: string }).userId = String(req.headers["x-test-user"]);
    req.userRole = "admin";
  },
}));
vi.mock("../plugins/r2.js", () => ({
  creativeVideoKey: (c: string, id: string) => `campaigns/${c}/creatives/${id}.mp4`,
  creativeThumbnailKey: (c: string, id: string) => `campaigns/${c}/creatives/${id}.jpg`,
  headObject: async () => ({ sizeBytes: 1000, contentType: "video/mp4" }),
  presignUpload: async (k: string) => `https://r2.invalid/${k}`,
  presignDownload: async (k: string) => `https://r2.invalid/${k}`,
  deleteObject: async () => undefined,
  getObjectBytes: async () => Buffer.from("logo"),
}));
vi.mock("../lib/imageSize.js", () => ({ checkLogo: () => ({ ok: true }) }));
vi.mock("../lib/ops/notify.js", () => ({ notifyOps: holder.ops }));
vi.mock("../lib/googleAds/env.js", async (orig) => ({
  ...(await orig<typeof import("../lib/googleAds/env.js")>()),
  isGoogleAdsConfigured: () => true,
}));
vi.mock("../lib/googleAds/mcc.js", async (orig) => ({
  ...(await orig<typeof import("../lib/googleAds/mcc.js")>()),
  mccAccessToken: async () => "token",
  isMccConfigured: () => true,
  enableCampaign: holder.enable,
}));
vi.mock("../lib/googleAds/client.js", async (orig) => ({
  ...(await orig<typeof import("../lib/googleAds/client.js")>()),
  getCustomerDetails: async () => ({ isManager: false, timeZone: "America/New_York" }),
}));
vi.mock("../lib/googleAds/campaigns.js", async (orig) => ({
  ...(await orig<typeof import("../lib/googleAds/campaigns.js")>()),
  resolveZipCriteria: holder.zips,
}));
vi.mock("../lib/googleAds/demandGen.js", async (orig) => ({
  ...(await orig<typeof import("../lib/googleAds/demandGen.js")>()),
  launchDemandGen: holder.launch,
  findLogoAsset: async () => "customers/1/assets/1",
  findYoutubeVideoAsset: async () => null,
}));
vi.mock("../lib/youtube/upload.js", async (orig) => ({
  ...(await orig<typeof import("../lib/youtube/upload.js")>()),
  setVideoPrivate: holder.setPrivate,
}));
vi.mock("../lib/youtube/existing.js", async (orig) => ({
  ...(await orig<typeof import("../lib/youtube/existing.js")>()),
  checkYoutubeVideo: holder.check,
}));

let app: FastifyInstance;
let pg: PGlite;
let admin: string;
let internal: string;
let shop: string;
const account: Record<string, string> = {};

const call = (user: string, method: "POST" | "PATCH" | "DELETE" | "GET", url: string, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { "x-test-user": user, "x-test-role": user === admin ? "admin" : "advertiser" },
    ...(payload ? { payload } : {}),
  });

const base = {
  runDays: 7,
  name: "Creator test",
  businessName: "StoryVault",
  businessCategory: "Story channel",
  landingUrl: "https://example.com/start",
  dailyBudgetCents: 500,
  targetZipCodes: [] as string[],
};
const create = (user: string, extra: object) => call(user, "POST", "/campaigns", { ...base, ...extra });
const newCampaign = async (user: string, extra: object = { targetCountries: ["IN"] }) => (await create(user, extra)).json().id as string;
const link = (user: string, id: string, url = `https://youtu.be/${VIDEO}`) =>
  call(user, "POST", `/campaigns/${id}/creatives/youtube`, { url, rightsAttested: true, attestation: ATTEST });
const dryRun = (user: string, id: string) =>
  call(user, "POST", `/campaigns/${id}/launch`, { adAccountId: account[user], validateOnly: true, attestation: ATTEST });
const jobs = async () => (await pg.query(`select id from youtube_upload_jobs`)).rows.length;

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  holder.db = drizzle(pg, { schema });
  const user = async (email: string, role: string, isInternal: boolean) => {
    const id = (
      await pg.query<{ id: string }>(
        `insert into users (email, password_hash, role, is_internal) values ($1, 'x', $2, $3) returning id`,
        [email, role, isInternal],
      )
    ).rows[0]!.id;
    await pg.query(`insert into terms_acceptances (user_id, version) values ($1, $2)`, [id, TERMS_VERSION]);
    const [acct] = await (holder.db as ReturnType<typeof drizzle<typeof schema>>)
      .insert(schema.adAccounts)
      .values({ userId: id, customerId: "1234567890", isManaged: true, billingMode: "platform", billingLinkStatus: "active", provisionStatus: "active", currencyCode: "USD" })
      .returning();
    account[id] = acct!.id;
    await (holder.db as ReturnType<typeof drizzle<typeof schema>>)
      .insert(schema.assets)
      .values({ userId: id, kind: "logo", r2Key: `logo/${id}`, contentType: "image/png", sizeBytes: 10 } as never);
    return id;
  };
  admin = await user("admin@x.test", "admin", false);
  internal = await user("story@x.test", "advertiser", true);
  shop = await user("shop@x.test", "advertiser", false);

  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register((await import("./campaigns.js")).campaignRoutes);
  await app.register((await import("./uploads.js")).uploadRoutes);
  await app.register((await import("./launch.js")).launchRoutes);
  await app.register((await import("./videoReviews.js")).videoReviewRoutes);
  await app.register((await import("./spendApproval.js")).spendApprovalRoutes);
  await app.register((await import("./campaignRunState.js")).campaignRunStateRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
});
beforeEach(() => {
  vi.clearAllMocks();
  holder.check.mockResolvedValue({ ok: true, title: "Ramayan map", channelName: "StoryVault", channelUrl: null });
});

describe("whole-country campaigns", () => {
  it("an internal account and an admin may target India with no codes", async () => {
    for (const u of [internal, admin]) {
      const res = await create(u, { targetCountries: ["IN"] });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ targetCountries: ["IN"], targetZipCodes: [] });
    }
  });

  it("a shop may not, on create or by editing, and its ZIP campaigns are unchanged", async () => {
    const res = await create(shop, { targetCountries: ["IN"] });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("country_targeting_not_available");
    const ok = await create(shop, { targetZipCodes: ["10001"] });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().targetCountries).toBeNull();
    const edit = await call(shop, "PATCH", `/campaigns/${ok.json().id}`, { targetZipCodes: [], targetCountries: ["US"] });
    expect(edit.statusCode).toBe(403);
  });

  it("no area at all is still refused, and so is an empty country list", async () => {
    for (const extra of [{}, { targetCountries: [] }, { targetCountries: null }]) {
      const res = await create(internal, extra);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("zip_codes_required");
    }
  });

  it("codes and a country together, an unknown country and a repeated one are refused", async () => {
    expect((await create(internal, { targetZipCodes: ["333026"], targetCountries: ["IN"] })).json().error).toBe("one_kind_of_area_only");
    expect((await create(internal, { targetCountries: ["XX"] })).statusCode).toBe(400);
    expect((await create(internal, { targetCountries: ["IN", "IN"] })).statusCode).toBe(400);
  });

  it("real estate keeps its radius rule", async () => {
    const res = await create(admin, { businessCategory: "Real estate", targetCountries: ["US"] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("housing_country_targeting_not_allowed");
  });

  it("switching a draft from a country to PIN codes needs both changes", async () => {
    const id = await newCampaign(internal);
    expect((await call(internal, "PATCH", `/campaigns/${id}`, { targetZipCodes: ["333026"] })).json().error).toBe("one_kind_of_area_only");
    const res = await call(internal, "PATCH", `/campaigns/${id}`, { targetZipCodes: ["333026"], targetCountries: null });
    expect(res.json()).toMatchObject({ targetZipCodes: ["333026"], targetCountries: null });
  });

  it("the database itself refuses a campaign with no area", async () => {
    await expect(
      pg.query(
        `insert into campaigns (user_id, name, business_name, business_category, target_zip_codes, target_countries, daily_budget_cents)
         values ($1, 'c', 'b', 'x', '{}', '{}', 500)`,
        [internal],
      ),
    ).rejects.toThrow(/campaigns_zips_check/);
  });

  it("is never sent to Meta", async () => {
    const { metaPlanIssues } = await import("../lib/metaAds/plan.js");
    const issues = metaPlanIssues({
      businessCategory: "Story channel", targetZipCodes: [], targetAddress: null, audienceFilters: null,
      landingUrl: "https://example.com", currencyCode: "USD", dailyBudgetCents: 500, radiusMiles: 10,
    } as never);
    expect(issues).toContain("zip_codes_required");
  });
});

describe("a video already on YouTube", () => {
  it("admin: linked and approved, nothing queued for upload, no other shape made", async () => {
    const id = await newCampaign(admin);
    const before = await jobs();
    const res = await link(admin, id);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      kind: "upload", youtubeVideoId: VIDEO, youtubeUploadStatus: "done", youtubeChannelSource: "external",
      reviewStatus: "approved", videoKey: null, renderInfo: { engine: "youtube", title: "Ramayan map", channelName: "StoryVault" },
    });
    expect(await jobs()).toBe(before);
    expect((await pg.query(`select id from creatives where campaign_id = $1`, [id])).rows).toHaveLength(1);
  });

  it("internal: waits for review; approving it uploads nothing and unlocks the dry run", async () => {
    const id = await newCampaign(internal);
    const creative = (await link(internal, id)).json();
    expect(creative.reviewStatus).toBe("pending_review");
    expect(holder.ops.mock.calls[0]![0].message).toContain(`watch?v=${VIDEO}`);
    expect((await dryRun(internal, id)).json().error).toBe("video_pending_review");

    const queue = (await call(admin, "GET", "/admin/video-reviews")).json().videos;
    expect(queue.find((v: { creativeId: string }) => v.creativeId === creative.id)).toMatchObject({ youtubeVideoId: VIDEO, videoUrl: null });

    const before = await jobs();
    expect((await call(admin, "POST", `/admin/video-reviews/${creative.id}`, { decision: "approve" })).statusCode).toBe(200);
    expect(await jobs()).toBe(before);

    const res = await dryRun(internal, id);
    expect(res.json()).toMatchObject({ validateOnly: true, ok: true, countriesTargeted: ["IN"], videos: 1 });
    expect(holder.zips).not.toHaveBeenCalled();
    expect(holder.launch).toHaveBeenCalledTimes(1);
    const [, plan, opts] = holder.launch.mock.calls[0] as unknown as [unknown, Record<string, unknown>, unknown];
    expect(plan.geoTargetConstants).toEqual(["geoTargetConstants/2356"]);
    expect(plan.videos).toMatchObject([{ youtubeVideoId: VIDEO }]);
    expect(opts).toEqual({ validateOnly: true });
  });

  it("a ZIP campaign still resolves its codes", async () => {
    const id = await newCampaign(admin, { targetZipCodes: ["333026"] });
    await link(admin, id);
    expect((await dryRun(admin, id)).json()).toMatchObject({ ok: true, zipCodesTargeted: 1, countriesTargeted: [] });
    expect(holder.zips).toHaveBeenCalledTimes(1);
  });

  it("launch stops if the video has since gone private, but not if YouTube can't be reached", async () => {
    const id = await newCampaign(admin);
    await link(admin, id);
    holder.check.mockResolvedValue({ ok: false, error: "youtube_video_unavailable" });
    const gone = await dryRun(admin, id);
    expect(gone.statusCode).toBe(409);
    expect(gone.json().error).toBe("youtube_video_unavailable");
    expect(holder.launch).not.toHaveBeenCalled();
    holder.check.mockResolvedValue({ ok: false, error: "youtube_check_failed" });
    expect((await dryRun(admin, id)).statusCode).toBe(200);
  });

  it("refuses a shop, a missing tick, a bad link and a video nobody can watch", async () => {
    const shopCampaign = await newCampaign(shop, { targetZipCodes: ["10001"] });
    expect((await link(shop, shopCampaign)).statusCode).toBe(403);
    const id = await newCampaign(internal);
    expect((await call(internal, "POST", `/campaigns/${id}/creatives/youtube`, { url: `https://youtu.be/${VIDEO}`, rightsAttested: true })).statusCode).toBe(400);
    expect((await link(internal, id, "https://vimeo.com/1")).json().error).toBe("not_a_youtube_link");
    expect(holder.check).not.toHaveBeenCalled();
    holder.check.mockResolvedValue({ ok: false, error: "youtube_video_unavailable" });
    expect((await link(internal, id)).json().error).toBe("youtube_video_unavailable");
    expect((await link(admin, id)).statusCode).toBe(404);
  });

  it("one linked video per campaign, never mixed with an uploaded file; removing it frees the slot", async () => {
    const id = await newCampaign(admin);
    const first = (await link(admin, id)).json();
    expect((await link(admin, id)).json().error).toBe("already_has_video");
    const wide = { width: 1920, height: 1080, durationSeconds: 20 };
    const tall = { width: 1080, height: 1920, durationSeconds: 20 };
    for (const meta of [wide, tall]) {
      expect((await call(admin, "POST", `/campaigns/${id}/creatives/upload-url`, meta)).json().error).toBe("already_has_video");
    }
    expect((await call(admin, "DELETE", `/creatives/${first.id}`)).statusCode).toBe(204);
    expect((await link(admin, id)).statusCode).toBe(201);
  });

  it("taking the ad down never touches the creator's own video", async () => {
    const id = await newCampaign(admin);
    await link(admin, id);
    const { takeDownCampaign } = await import("../lib/compliance/takedown.js");
    const r = await takeDownCampaign({ campaignId: id, adminId: admin, reason: "test" } as never);
    expect(holder.setPrivate).not.toHaveBeenCalled();
    expect(r).toMatchObject({ videos: [] });
  });
});

describe("the money lock", () => {
  const spend = (user: string, id: string, totalMinor: number) => call(user, "POST", `/campaigns/${id}/spend-approval`, { totalMinor });
  const state = async (user: string, id: string) => (await call(user, "GET", `/campaigns/${id}/spend-approval`)).json();
  const decide = (user: string, id: string, body: object) => call(user, "POST", `/admin/spend-approvals/${id}`, body);
  const launch = (user: string, id: string) => call(user, "POST", `/campaigns/${id}/launch`, { adAccountId: account[user], attestation: ATTEST });
  const fund = (user: string, minor: number) =>
    pg.query(
      `insert into wallets (user_id, currency_code, balance_minor) values ($1, 'USD', $2) on conflict (user_id) do update set balance_minor = excluded.balance_minor`,
      [user, minor],
    );
  /** An internal account's India ad with an approved video: only the money is left. */
  async function readyAd(extra: object = {}) {
    const id = await newCampaign(internal, { targetCountries: ["IN"], ...extra });
    const c = (await link(internal, id)).json();
    await call(admin, "POST", `/admin/video-reviews/${c.id}`, { decision: "approve" });
    return id;
  }
  const lastPlan = () => holder.launch.mock.calls.at(-1)![1] as Record<string, unknown>;

  it("nothing launches until an admin approves the exact total; then Google holds that total", async () => {
    await fund(internal, 5000);
    const id = await readyAd();
    expect(await state(internal, id)).toMatchObject({ needed: true, totalMinor: 3500, runDays: 7, state: "spend_approval_required", capMinor: null });
    expect((await launch(internal, id)).json().error).toBe("spend_approval_required");

    expect((await spend(internal, id, 9999)).json().error).toBe("spend_total_changed");
    expect((await spend(internal, id, 3500)).json()).toEqual({ status: "pending", totalMinor: 3500 });
    expect((await launch(internal, id)).json().error).toBe("spend_approval_pending");
    expect(holder.launch).not.toHaveBeenCalled();

    // The owner can't approve it, and neither can the wrong amount.
    expect((await decide(internal, id, { decision: "approve", totalMinor: 3500 })).statusCode).toBe(403);
    expect((await decide(admin, id, { decision: "approve", totalMinor: 7000 })).statusCode).toBe(409);
    const queue = (await call(admin, "GET", "/admin/spend-approvals")).json().approvals;
    expect(queue.find((q: { id: string }) => q.id === id)).toMatchObject({ totalMinor: 3500, runDays: 7, targetCountries: ["IN"], changed: false });
    expect((await decide(admin, id, { decision: "approve", totalMinor: 3500 })).json()).toEqual({ status: "approved", totalMinor: 3500 });
    expect((await decide(admin, id, { decision: "approve", totalMinor: 3500 })).json().error).toBe("not_pending");

    // No plan, no card on file: our own account pays no plan fee.
    const res = await launch(internal, id);
    expect(res.statusCode).toBe(200);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    const end = new Date(`${today}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 6);
    expect(lastPlan()).toMatchObject({ totalBudgetCents: 3500, endDate: end.toISOString().slice(0, 10), adSchedule: [] });
    expect(res.json().campaign).toMatchObject({ status: "live", spendCapMinor: 3500 });
    expect((await pg.query(`select id from subscriptions where user_id = $1`, [internal])).rows).toHaveLength(0);

    // A capped ad may be paused and switched on again.
    await pg.query(`update campaigns set status = 'paused' where id = $1`, [id]);
    expect((await call(internal, "POST", `/campaigns/${id}/resume`)).statusCode).toBe(200);
    await pg.query(`update campaigns set status = 'paused' where id = $1`, [id]);
  });

  it("changing the budget or the days after the OK cancels it", async () => {
    await fund(internal, 50_000);
    for (const edit of [{ runDays: 14 }, { dailyBudgetCents: 1000 }, { runDays: null }]) {
      const id = await readyAd();
      await spend(internal, id, 3500);
      await decide(admin, id, { decision: "approve", totalMinor: 3500 });
      expect((await call(internal, "PATCH", `/campaigns/${id}`, edit)).statusCode).toBe(200);
      const res = await launch(internal, id);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe("runDays" in edit && edit.runDays === null ? "run_length_required" : "spend_total_changed");
    }
    expect(holder.launch).not.toHaveBeenCalled();
  });

  it("an edit while it waits can't be approved, and asking again fixes it", async () => {
    const id = await readyAd();
    await spend(internal, id, 3500);
    await call(internal, "PATCH", `/campaigns/${id}`, { dailyBudgetCents: 2000 });
    expect((await decide(admin, id, { decision: "approve", totalMinor: 3500 })).statusCode).toBe(409);
    expect((await spend(internal, id, 14_000)).json().status).toBe("pending");
    expect((await decide(admin, id, { decision: "approve", totalMinor: 14_000 })).statusCode).toBe(200);
  });

  it("a refusal shows its reason and blocks the launch; asking again is allowed", async () => {
    const id = await readyAd();
    await spend(internal, id, 3500);
    expect((await decide(admin, id, { decision: "reject" })).statusCode).toBe(400);
    await decide(admin, id, { decision: "reject", reason: "Not this month" });
    expect(await state(internal, id)).toMatchObject({ state: "spend_approval_rejected", reason: "Not this month" });
    expect((await launch(internal, id)).json().error).toBe("spend_approval_rejected");
    expect((await spend(internal, id, 3500)).json().status).toBe("pending");
  });

  it("an approval doesn't replace the money: an empty ad budget still stops it", async () => {
    await fund(internal, 0);
    const id = await readyAd();
    await spend(internal, id, 3500);
    await decide(admin, id, { decision: "approve", totalMinor: 3500 });
    expect((await launch(internal, id)).json().error).toBe("insufficient_funds");
  });

  it("covers an internal account's ordinary ZIP ad and an admin's creator ad", async () => {
    const zip = await newCampaign(internal, { targetZipCodes: ["10001"] });
    expect((await state(internal, zip)).needed).toBe(true);
    const country = await newCampaign(admin);
    expect((await state(admin, country)).needed).toBe(true);
    // An admin's own ZIP ad is free of it until they ask for a total.
    const own = await newCampaign(admin, { targetZipCodes: ["333026"] });
    expect((await state(admin, own)).needed).toBe(false);
    await spend(admin, own, 3500);
    expect((await state(admin, own)).needed).toBe(true);
  });

  it("a shop is untouched: no lock, a daily budget, and the plan still applies", async () => {
    await fund(shop, 50_000);
    const id = await newCampaign(shop, { targetZipCodes: ["10001"], runDays: null });
    expect((await state(shop, id)).needed).toBe(false);
    expect((await launch(shop, id)).json().error).toBe("plan_required");
    expect((await state(internal, id)).error).toBe("not_found");
  });

  it("one of our ads started before the lock never switches back on, by hand or by a top-up", async () => {
    await fund(internal, 50_000);
    const id = await newCampaign(internal, { targetZipCodes: ["10001"] });
    await pg.query(
      `update campaigns set status = 'paused', paused_for_funds_at = now(), google_campaign_resource_name = 'c/old', ad_account_id = $2 where id = $1`,
      [id, account[internal]],
    );
    const res = await call(internal, "POST", `/campaigns/${id}/resume`);
    expect(res.json().error).toBe("spend_cap_required");
    const { resumeFundedCampaigns } = await import("../lib/billing/resume.js");
    expect(await resumeFundedCampaigns(internal)).toBe(0);
    expect(holder.enable).not.toHaveBeenCalled();
  });

  it("a plan an internal account already had is left to run out, never restarted", async () => {
    const { planBillingAction } = await import("../lib/planBilling/policy.js");
    const sub = { line: "youtube", status: "active", cancelAtPeriodEnd: false, currentPeriodEnd: new Date(Date.now() + 864e5) } as never;
    const args = { exempt: false, running: true, now: new Date(), oneTime: true };
    const kinds = [planBillingAction({ ...args, sub }).kind, planBillingAction({ ...args, sub: null }).kind];
    expect(kinds).toEqual([expect.stringMatching(/none|stop_at_period_end/), "none"]);
    const { planGateFor, planAllowsRunningFor, restartPlanOffSession } = await import("../lib/planBilling/index.js");
    expect(await planGateFor(internal)).toEqual({ ok: true });
    expect(await planAllowsRunningFor(internal)).toBe(true);
    expect(await restartPlanOffSession(internal)).toEqual({ ok: false, reason: "exempt" });
    expect((await planGateFor(shop)).ok).toBe(false);
  });
});
