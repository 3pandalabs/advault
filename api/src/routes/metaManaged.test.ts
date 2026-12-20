// The AdVault-managed Meta flow (pool, approval, guardrails, status sync)
// through Fastify against PGlite, with Meta's HTTP mocked. Includes the proof
// that an ordinary customer account is refused on every Meta route.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";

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
    METRICS_TOKEN: "metrics-token-for-tests",
  };
  for (const [k, v] of Object.entries(dummy)) process.env[k] ??= v;
  return { db: null as unknown };
});

vi.mock("../db/index.js", () => ({
  get db() {
    return holder.db;
  },
}));
vi.mock("../plugins/r2.js", () => ({ getObjectBytes: async () => Buffer.from("fake-mp4-bytes") }));

let app: FastifyInstance;
let pg: PGlite;
let adminId: string;
let customerId: string;
let internalId: string;
let allowedId: string;
let sign: (p: { sub: string; role: "admin" | "advertiser" }) => string;
let runSync: () => Promise<{ campaigns: number; rows: number; statuses: number }>;

const calls: { method: string; url: string; body: string }[] = [];

type Opts = { adSetError?: { message: string; code: number }; adStatus?: Record<string, unknown> };

function metaFetch(o: Opts = {}) {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const raw = init?.body;
    const body = typeof raw === "string" ? raw : raw instanceof FormData ? [...raw.keys()].join(",") : "";
    calls.push({ method: init?.method ?? "GET", url, body });
    const ok = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
    if (url.includes("/advideos")) {
      const phase = raw instanceof FormData ? raw.get("upload_phase") : null;
      if (phase === "start") return ok({ upload_session_id: "s1", video_id: "vid1", start_offset: "0", end_offset: "14" });
      if (phase === "transfer") return ok({ start_offset: "14", end_offset: "14" });
      return ok({ success: true });
    }
    if (url.includes("/vid1?")) return ok({ status: { video_status: "ready" }, picture: "https://t.example/p.jpg" });
    if (/\/act_\d+\?/.test(url)) return ok({ currency: "USD", account_status: 1 });
    if (/\/act_\d+\/campaigns$/.test(url)) return ok(body.includes("validate_only") ? { success: true } : { id: `c${calls.length}` });
    if (/\/act_\d+\/adsets$/.test(url)) {
      return o.adSetError
        ? new Response(JSON.stringify({ error: o.adSetError }), { status: 400 })
        : ok({ id: `s${calls.length}` });
    }
    if (/\/act_\d+\/adcreatives$/.test(url)) return ok({ id: `cr${calls.length}` });
    if (/\/act_\d+\/ads\?/.test(url)) return ok({ data: [{ id: "ADX", ...(o.adStatus ?? {}) }] });
    if (/\/act_\d+\/ads$/.test(url)) return ok({ id: "ADX" });
    if (/\/insights\?/.test(url)) return ok({ data: [] });
    if (/\/(c|s|ADX)\w*$/.test(url)) return ok({ success: true });
    return new Response(JSON.stringify({ error: { message: `unmocked ${url}` } }), { status: 500 });
  });
}

async function newUser(email: string, role: "admin" | "advertiser", internal = false): Promise<string> {
  const r = await pg.query<{ id: string }>(
    `insert into users (email, password_hash, role, is_internal) values ($1, 'x', $2, $3) returning id`,
    [email, role, internal],
  );
  return r.rows[0]!.id;
}

async function newCampaign(userId: string, over: { category?: string; budget?: number; radius?: number } = {}) {
  const housing = (over.category ?? "").toLowerCase().includes("real");
  const addr = JSON.stringify({ street: "1 Main St", city: "Newark", state: "NJ", postalCode: "07102" });
  const r = await pg.query<{ id: string }>(
    `insert into campaigns (user_id, name, business_name, business_category, landing_url, target_zip_codes, radius_miles, target_address, daily_budget_cents)
     values ($1, 'Test', 'Biz', $2, 'https://biz.example', $3, $4, $5::jsonb, $6) returning id`,
    [userId, over.category ?? "Software", housing ? [] : ["10001"], over.radius ?? 15, housing ? addr : null, over.budget ?? 1500],
  );
  const id = r.rows[0]!.id;
  await pg.query(`insert into creatives (campaign_id, aspect_ratio, render_status, video_key) values ($1, '9:16', 'ready', 'k/v.mp4')`, [id]);
  return id;
}

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  // Idempotent: a second run is a no-op.
  await pg.exec(readFileSync(join(dir, "0056_meta_managed.sql"), "utf8"));
  holder.db = drizzle(pg, { schema });
  adminId = await newUser("admin@x.test", "admin");
  customerId = await newUser("shop@x.test", "advertiser");
  internalId = await newUser("rsvp@3pandalabs.test", "advertiser", true);
  allowedId = await newUser("invited@x.test", "advertiser");
  await pg.query(`update users set meta_ads_enabled = true where id = $1`, [allowedId]);
  sign = (await import("../auth/jwt.js")).signAccessToken;
  const { authPlugin } = await import("../auth/plugin.js");
  const { metaAdsRoutes } = await import("./metaAds.js");
  runSync = (await import("../lib/metaAds/metrics.js")).runMetaMetricsSync;
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(authPlugin);
  await app.register(metaAdsRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
});

const envKeys = [
  "META_ADS_MODE",
  "META_ADS_ACCESS_TOKEN",
  "META_ADS_AD_ACCOUNT_ID",
  "META_ADS_PAGE_ID",
  "META_ADS_MAX_DAILY_BUDGET_CENTS",
  "META_ADS_MIN_DAILY_BUDGET_CENTS",
  "META_ADS_BRANDING_LINE",
];
function enable(mode = "internal") {
  process.env.META_ADS_MODE = mode;
  process.env.META_ADS_ACCESS_TOKEN = "tok-secret-value";
  process.env.META_ADS_AD_ACCOUNT_ID = "123";
  process.env.META_ADS_PAGE_ID = "456";
}

beforeEach(async () => {
  calls.length = 0;
  process.env.META_VIDEO_POLL_MS = "1";
  await pg.query(`delete from meta_ad_accounts`);
  await pg.query(`delete from campaigns`);
});
afterEach(() => {
  for (const k of envKeys) delete process.env[k];
  vi.unstubAllGlobals();
});

const call = (method: "GET" | "POST" | "PATCH", url: string, token: string, payload?: unknown) =>
  app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload: payload as object } : {}) });
const admin = () => sign({ sub: adminId, role: "admin" });
const internalUser = () => sign({ sub: internalId, role: "advertiser" });
const allowedUser = () => sign({ sub: allowedId, role: "advertiser" });
const customer = () => sign({ sub: customerId, role: "advertiser" });
const row = async (id: string) => (await pg.query<Record<string, unknown>>(`select * from campaigns where id = $1`, [id])).rows[0]!;

describe("an ordinary customer account is refused everywhere", () => {
  const fakeId = "11111111-1111-4111-8111-111111111111";
  const routes: ["GET" | "POST" | "PATCH", string, unknown?][] = [
    ["GET", "/campaigns/ID/meta"],
    ["POST", "/campaigns/ID/meta/validate"],
    ["POST", "/campaigns/ID/meta/draft"],
    ["POST", "/campaigns/ID/meta/go-live", { confirm: true }],
    ["POST", "/campaigns/ID/meta/pause"],
    ["POST", "/campaigns/ID/meta/request-approval"],
    ["GET", "/admin/meta-approvals"],
    ["POST", "/admin/meta-approvals/ID", { decision: "approve" }],
    ["GET", "/admin/meta-ad-accounts"],
    ["POST", "/admin/meta-ad-accounts", { adAccountId: "99999999" }],
    ["PATCH", "/admin/meta-ad-accounts/99999999", { status: "paused" }],
  ];

  for (const mode of ["admin", "internal", "allowlist"]) {
    it(`gets 403 on every route and a disabled status in ${mode} mode, including on its own campaign`, async () => {
      enable(mode);
      vi.stubGlobal("fetch", metaFetch());
      const own = await newCampaign(customerId);
      for (const [method, url, payload] of routes) {
        for (const id of [own, fakeId]) {
          const res = await call(method, url.replace("ID", id), customer(), payload);
          expect(res.statusCode, `${method} ${url}`).toBe(403);
        }
      }
      expect((await call("GET", "/meta-ads/status", customer())).json()).toEqual({ enabled: false });
      expect(calls).toHaveLength(0); // never reached Meta
      expect((await row(own)).meta_status).toBeNull();
    });
  }

  it("an internal account that is un-marked, or in admin mode, is refused too", async () => {
    enable("admin");
    const own = await newCampaign(internalId);
    expect((await call("POST", `/campaigns/${own}/meta/request-approval`, internalUser())).statusCode).toBe(403);
    enable("internal");
    await pg.query(`update users set is_internal = false where id = $1`, [internalId]);
    expect((await call("POST", `/campaigns/${own}/meta/request-approval`, internalUser())).statusCode).toBe(403);
    await pg.query(`update users set is_internal = true where id = $1`, [internalId]);
  });

  it("internal viewers are refused the admin tools and the pool", async () => {
    enable("internal");
    const own = await newCampaign(internalId);
    for (const [method, url, payload] of routes.filter(([, u]) => !/request-approval|pause|\/meta$/.test(u))) {
      expect((await call(method, url.replace("ID", own), internalUser(), payload)).statusCode, `${method} ${url}`).toBe(403);
    }
  });
});

describe("ad account pool and allocator", () => {
  it("falls back to the env account while the pool is empty", async () => {
    enable("admin");
    vi.stubGlobal("fetch", metaFetch());
    const list = (await call("GET", "/admin/meta-ad-accounts", admin())).json();
    expect(list.accounts).toMatchObject([{ adAccountId: "123", source: "env" }]);
    const id = await newCampaign(internalId);
    expect((await call("POST", `/campaigns/${id}/meta/draft`, admin())).statusCode).toBe(200);
    expect(calls.some((c) => c.url.endsWith("/act_123/campaigns"))).toBe(true);
    expect((await row(id)).meta_ad_account_id).toBe("123");
  });

  it("picks the active account with the most headroom, never a paused or disabled one", async () => {
    enable("admin");
    vi.stubGlobal("fetch", metaFetch());
    for (const [acct, cap] of [["111111", 5000], ["222222", 9000], ["333333", 99000]] as const) {
      expect((await call("POST", "/admin/meta-ad-accounts", admin(), { adAccountId: acct, dailySpendCapCents: cap })).statusCode).toBe(201);
    }
    expect((await call("POST", "/admin/meta-ad-accounts", admin(), { adAccountId: "act_111111" })).statusCode).toBe(409);
    expect((await call("PATCH", "/admin/meta-ad-accounts/333333", admin(), { status: "paused" })).json().status).toBe("paused");
    const a = await newCampaign(internalId);
    await call("POST", `/campaigns/${a}/meta/draft`, admin());
    expect((await row(a)).meta_ad_account_id).toBe("222222");
    expect(calls.some((c) => c.url.endsWith("/act_222222/campaigns"))).toBe(true);
    await call("PATCH", "/admin/meta-ad-accounts/222222", admin(), { status: "disabled" });
    const b = await newCampaign(internalId);
    await call("POST", `/campaigns/${b}/meta/draft`, admin());
    expect((await row(b)).meta_ad_account_id).toBe("111111");
  });

  it("an existing campaign on a paused account shows a clear status, can't go live, can still be paused", async () => {
    enable("admin");
    vi.stubGlobal("fetch", metaFetch());
    await call("POST", "/admin/meta-ad-accounts", admin(), { adAccountId: "444444", dailySpendCapCents: 9000 });
    const id = await newCampaign(internalId);
    await call("POST", `/campaigns/${id}/meta/draft`, admin());
    await call("PATCH", "/admin/meta-ad-accounts/444444", admin(), { status: "paused" });
    const live = await call("POST", `/campaigns/${id}/meta/go-live`, admin(), { confirm: true });
    expect(live.statusCode).toBe(409);
    expect(live.json().error).toBe("meta_account_unavailable");
    expect((await call("GET", `/campaigns/${id}/meta`, admin())).json().display).toMatchObject({ state: "account_problem" });
    expect((await call("POST", `/campaigns/${id}/meta/pause`, admin())).statusCode).toBe(200);
  });

  it("enforces the per-account daily cap at create and go-live", async () => {
    enable("admin");
    vi.stubGlobal("fetch", metaFetch());
    await call("POST", "/admin/meta-ad-accounts", admin(), { adAccountId: "555555", dailySpendCapCents: 2000 });
    const a = await newCampaign(internalId);
    const b = await newCampaign(internalId);
    expect((await call("POST", `/campaigns/${a}/meta/draft`, admin())).statusCode).toBe(200);
    expect((await call("POST", `/campaigns/${a}/meta/go-live`, admin(), { confirm: true })).statusCode).toBe(200);
    const second = await call("POST", `/campaigns/${b}/meta/draft`, admin());
    expect(second.statusCode).toBe(409);
    expect(second.json().error).toBe("meta_no_account_available");
    // Raising the cap makes room.
    await call("PATCH", "/admin/meta-ad-accounts/555555", admin(), { dailySpendCapCents: 4000 });
    expect((await call("POST", `/campaigns/${b}/meta/draft`, admin())).statusCode).toBe(200);
    // Lower the cap under what is live: go-live of the second is refused.
    await call("PATCH", "/admin/meta-ad-accounts/555555", admin(), { dailySpendCapCents: 2000 });
    const full = await call("POST", `/campaigns/${b}/meta/go-live`, admin(), { confirm: true });
    expect(full.json().error).toBe("meta_account_cap_reached");
  });
});

describe("approval for internal viewers", () => {
  it("send -> reject with a reason -> fix and resend -> approve creates a paused draft only", async () => {
    enable("internal");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId);
    const sent = await call("POST", `/campaigns/${id}/meta/request-approval`, internalUser());
    expect(sent.statusCode).toBe(200);
    expect(sent.json().approval.status).toBe("pending_approval");
    expect(calls.some((c) => /\/act_\d+\/(adsets|adcreatives|ads|advideos)/.test(c.url))).toBe(false);
    expect((await call("POST", `/campaigns/${id}/meta/request-approval`, internalUser())).json().error).toBe("already_pending");

    const queue = (await call("GET", "/admin/meta-approvals", admin())).json();
    expect(queue.approvals.map((a: { id: string }) => a.id)).toContain(id);

    expect((await call("POST", `/admin/meta-approvals/${id}`, admin(), { decision: "reject", reason: "  " })).statusCode).toBe(400);
    const rej = await call("POST", `/admin/meta-approvals/${id}`, admin(), { decision: "reject", reason: "Please add your phone number" });
    expect(rej.json().approval.status).toBe("rejected");
    const seen = (await call("GET", `/campaigns/${id}/meta`, internalUser())).json();
    expect(seen.display).toMatchObject({ state: "approval_rejected", reason: "Please add your phone number" });
    expect(seen.ids).toEqual({ campaign: null, adSet: null, ad: null });
    expect((await call("POST", `/admin/meta-approvals/${id}`, admin(), { decision: "approve" })).json().error).toBe("already_reviewed");

    expect((await call("POST", `/campaigns/${id}/meta/request-approval`, internalUser())).statusCode).toBe(200);
    const ok = await call("POST", `/admin/meta-approvals/${id}`, admin(), { decision: "approve" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().status).toBe("paused"); // NOT live without the explicit flag
    expect((await row(id)).meta_launched_at).toBeNull();
    expect((await call("POST", `/admin/meta-approvals/${id}`, admin(), { decision: "approve" })).statusCode).toBe(409);
  });

  it("approve with goLive turns it on; the viewer can always pause", async () => {
    enable("internal");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId);
    await call("POST", `/campaigns/${id}/meta/request-approval`, internalUser());
    const res = await call("POST", `/admin/meta-approvals/${id}`, admin(), { decision: "approve", goLive: true });
    expect(res.json().status).toBe("live");
    expect((await call("POST", `/campaigns/${id}/meta/pause`, internalUser())).json().status).toBe("paused");
    // Not someone else's campaign.
    const other = await newCampaign(adminId);
    expect((await call("POST", `/campaigns/${other}/meta/pause`, internalUser())).statusCode).toBe(404);
  });

  it("a campaign that fails validation is not sent for approval", async () => {
    enable("internal");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId, { category: "Real estate", radius: 5 });
    const res = await call("POST", `/campaigns/${id}/meta/request-approval`, internalUser());
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("meta_validation_failed");
    expect((await row(id)).meta_approval_status).toBeNull();
  });

  it("an admin has no approval step, and approving a never-requested campaign is refused", async () => {
    enable("internal");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId);
    expect((await call("POST", `/campaigns/${id}/meta/request-approval`, admin())).json().error).toBe("admin_uses_direct_flow");
    expect((await call("POST", `/admin/meta-approvals/${id}`, admin(), { decision: "approve" })).json().error).toBe("not_reviewable");
  });
});

describe("guardrails", () => {
  it("blocks credit, jobs and social issues for everyone, with a plain message", async () => {
    enable("admin");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId, { category: "Payday loans" });
    const v = (await call("POST", `/campaigns/${id}/meta/validate`, admin())).json();
    expect(v.ok).toBe(false);
    expect(v.issues[0]).toMatchObject({ code: "category_not_available" });
    expect(v.issues[0].detail).toContain("not available yet");
    const d = await call("POST", `/campaigns/${id}/meta/draft`, admin());
    expect(d.statusCode).toBe(403);
    expect(d.json().error).toBe("category_not_available");
  });

  it("enforces the per-campaign daily budget limits from env", async () => {
    enable("admin");
    vi.stubGlobal("fetch", metaFetch());
    process.env.META_ADS_MAX_DAILY_BUDGET_CENTS = "1000";
    const high = await newCampaign(internalId, { budget: 1500 });
    expect((await call("POST", `/campaigns/${high}/meta/validate`, admin())).json().issues.map((i: { code: string }) => i.code)).toContain("budget_above_maximum");
    expect((await call("POST", `/campaigns/${high}/meta/draft`, admin())).json().error).toBe("meta_validation_failed");
    delete process.env.META_ADS_MAX_DAILY_BUDGET_CENTS;
    const low = await newCampaign(internalId, { budget: 300 });
    expect((await call("POST", `/campaigns/${low}/meta/validate`, admin())).json().issues.map((i: { code: string }) => i.code)).toContain("budget_below_minimum");
  });

  it("shows Meta failures in plain language, never raw Meta text", async () => {
    enable("admin");
    vi.stubGlobal("fetch", metaFetch({ adSetError: { message: "(#100) Error 9999: Your payment method was declined, act_123 token abc", code: 100 } }));
    const id = await newCampaign(internalId);
    const res = await call("POST", `/campaigns/${id}/meta/draft`, admin());
    expect(res.statusCode).toBe(502);
    expect(res.json().reason).toBe("payment");
    const text = JSON.stringify(res.json());
    expect(text).not.toContain("Error 9999");
    expect(text).toContain("payment method");
    expect(String((await row(id)).meta_error)).not.toContain("9999");
  });
});

describe("creative branding", () => {
  it("leads with the business name and adds the AdVault line unless switched off", async () => {
    enable("admin");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId);
    await call("POST", `/campaigns/${id}/meta/draft`, admin());
    const creative = calls.find((c) => /adcreatives$/.test(c.url))!;
    const spec = JSON.parse(creative.body).object_story_spec.video_data;
    expect(spec.message.startsWith("Biz")).toBe(true);
    expect(spec.message).toContain("Ad made with AdVault");
    expect(spec.title.startsWith("Biz")).toBe(true);
    calls.length = 0;
    process.env.META_ADS_BRANDING_LINE = "off";
    const id2 = await newCampaign(internalId);
    await call("POST", `/campaigns/${id2}/meta/draft`, admin());
    const c2 = JSON.parse(calls.find((c) => /adcreatives$/.test(c.url))!.body).object_story_spec.video_data;
    expect(c2.message).not.toContain("Ad made with AdVault");
  });
});

describe("ad status sync", () => {
  it("stores Meta's verdict, one call per account, and the card shows a plain reason", async () => {
    enable("admin");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId);
    await call("POST", `/campaigns/${id}/meta/draft`, admin());
    await call("POST", `/campaigns/${id}/meta/go-live`, admin(), { confirm: true });

    vi.stubGlobal(
      "fetch",
      metaFetch({
        adStatus: {
          effective_status: "DISAPPROVED",
          ad_review_feedback: { global: { "Personal attributes": "details" } },
          issues_info: [{ error_summary: "Ad doesn't follow our policy" }],
        },
      }),
    );
    calls.length = 0;
    const r = await runSync();
    expect(r.statuses).toBeGreaterThanOrEqual(1);
    expect(calls.filter((c) => /\/act_\d+\/ads\?/.test(c.url))).toHaveLength(1);
    const view = (await call("GET", `/campaigns/${id}/meta`, admin())).json();
    expect(view.display.state).toBe("rejected");
    expect(view.display.reason).toContain("Ad doesn't follow our policy");
    expect(view.display.reason).not.toContain("{");
  });
});

describe("allowlist mode (META_ADS_MODE=allowlist)", () => {
  it("an invited customer is refused in off, admin and internal mode, like any customer", async () => {
    vi.stubGlobal("fetch", metaFetch());
    const own = await newCampaign(allowedId, { category: "Plumbing" });
    for (const mode of ["off", "admin", "internal"]) {
      enable(mode);
      expect((await call("POST", `/campaigns/${own}/meta/request-approval`, allowedUser())).statusCode, mode).toBe(403);
      expect((await call("GET", "/meta-ads/status", allowedUser())).json().enabled, mode).toBe(false);
    }
    expect(calls).toHaveLength(0);
  });

  it("a customer who is not on the allowlist is refused 403 everywhere", async () => {
    enable("allowlist");
    vi.stubGlobal("fetch", metaFetch());
    const own = await newCampaign(customerId, { category: "Plumbing" });
    expect((await call("POST", `/campaigns/${own}/meta/request-approval`, customer())).statusCode).toBe(403);
    expect((await call("GET", `/campaigns/${own}/meta`, customer())).statusCode).toBe(403);
    expect((await call("GET", "/meta-ads/status", customer())).json()).toEqual({ enabled: false });
    expect((await row(own)).meta_approval_status).toBeNull();
  });

  it("internal accounts and admins work as before in allowlist mode", async () => {
    enable("allowlist");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId);
    expect((await call("POST", `/campaigns/${id}/meta/request-approval`, internalUser())).statusCode).toBe(200);
    expect((await call("GET", "/meta-ads/status", admin())).json()).toMatchObject({ enabled: true, mode: "allowlist", admin: true });
  });

  it("an invited customer on a local service: send for approval, admin approves a PAUSED draft, go-live is separate", async () => {
    enable("allowlist");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(allowedId, { category: "Plumbing" });
    expect((await call("GET", "/meta-ads/status", allowedUser())).json()).toMatchObject({ enabled: true, mode: "allowlist", admin: false });
    // customers never get the admin tools
    expect((await call("POST", `/campaigns/${id}/meta/draft`, allowedUser())).statusCode).toBe(403);
    expect((await call("POST", `/campaigns/${id}/meta/go-live`, allowedUser(), { confirm: true })).statusCode).toBe(403);
    expect((await call("GET", "/admin/meta-approvals", allowedUser())).statusCode).toBe(403);

    const sent = await call("POST", `/campaigns/${id}/meta/request-approval`, allowedUser());
    expect(sent.statusCode).toBe(200);
    expect(calls.some((c) => /\/act_\d+\/(adsets|adcreatives|ads|advideos)/.test(c.url))).toBe(false);
    const queue = (await call("GET", "/admin/meta-approvals", admin())).json();
    expect(queue.approvals.map((a: { id: string }) => a.id)).toContain(id);
    const ok = await call("POST", `/admin/meta-approvals/${id}`, admin(), { decision: "approve" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().status).toBe("paused");
    expect((await row(id)).meta_launched_at).toBeNull();
    const live = await call("POST", `/campaigns/${id}/meta/go-live`, admin(), { confirm: true });
    expect(live.statusCode).toBe(200);
  });

  it("refuses real estate and every excluded vertical with category_not_available and a reason", async () => {
    enable("allowlist");
    vi.stubGlobal("fetch", metaFetch());
    for (const [category, reason] of [
      ["Real estate", "real_estate"],
      ["Payday loans", "credit_financial"],
      ["Dentistry", "health"],
      ["Craft brewery", "alcohol"],
    ]) {
      const id = await newCampaign(allowedId, { category });
      const r = await call("POST", `/campaigns/${id}/meta/request-approval`, allowedUser());
      expect(r.statusCode, category).toBe(403);
      expect(r.json(), category).toMatchObject({ error: "category_not_available", reason });
      expect((await row(id)).meta_approval_status).toBeNull();
      // an admin cannot draft one for them either
      const d = await call("POST", `/campaigns/${id}/meta/draft`, admin());
      expect(d.statusCode, category).toBe(403);
      expect(d.json().error).toBe("category_not_available");
    }
    expect(calls.some((c) => /\/act_\d+\/campaigns$/.test(c.url) && !c.body.includes("validate_only"))).toBe(false);
  });

  it("refuses before/after photos for an allowlisted customer", async () => {
    enable("allowlist");
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(allowedId, { category: "Landscaping" });
    await pg.query(`update campaigns set before_after = $2::jsonb where id = $1`, [id, JSON.stringify([{ beforeAssetId: "a", afterAssetId: "b" }])]);
    const r = await call("POST", `/campaigns/${id}/meta/request-approval`, allowedUser());
    expect(r.statusCode).toBe(403);
    expect(r.json()).toMatchObject({ error: "category_not_available", reason: "before_after" });
  });

  it("the allowlist is admin-managed: only a signed-in admin can change it", async () => {
    enable("allowlist");
    const body = { email: "shop@x.test", enabled: true };
    expect((await call("POST", "/admin/meta-allowlist", customer(), body)).statusCode).toBe(403);
    expect((await call("POST", "/admin/meta-allowlist", allowedUser(), body)).statusCode).toBe(403);
    expect((await call("POST", "/admin/meta-allowlist", admin(), { email: "nobody@x.test", enabled: true })).statusCode).toBe(404);
    expect((await call("POST", "/admin/meta-allowlist", admin(), { email: "rsvp@3pandalabs.test", enabled: true })).json().error).toBe("already_has_access");
    expect((await call("POST", "/admin/meta-allowlist", admin(), body)).json()).toEqual(body);
    expect((await call("GET", "/admin/meta-allowlist", admin())).json().users.map((u: { email: string }) => u.email)).toContain("shop@x.test");
    expect((await call("GET", "/meta-ads/status", customer())).json()).toMatchObject({ enabled: true });
    await call("POST", "/admin/meta-allowlist", admin(), { ...body, enabled: false });
    expect((await call("GET", "/meta-ads/status", customer())).json()).toEqual({ enabled: false });
  });
});
