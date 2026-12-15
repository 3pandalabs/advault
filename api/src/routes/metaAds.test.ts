// Meta ads routes through Fastify against PGlite, with Meta's HTTP mocked.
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
let sign: (p: { sub: string; role: "admin" | "advertiser" }) => string;

const calls: { method: string; url: string; body: string }[] = [];

function metaFetch(failAdSet = false) {
  return vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const raw = init?.body;
    const body = typeof raw === "string" ? raw : raw instanceof FormData ? [...raw.keys()].join(",") : "";
    calls.push({ method: init?.method ?? "GET", url, body });
    const ok = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
    if (url.includes("/advideos")) {
      if (body.includes("upload_phase") && raw instanceof FormData) {
        const phase = raw.get("upload_phase");
        if (phase === "start") return ok({ upload_session_id: "s1", video_id: "vid1", start_offset: "0", end_offset: "14" });
        if (phase === "transfer") return ok({ start_offset: "14", end_offset: "14" });
        return ok({ success: true });
      }
    }
    if (url.includes("/vid1?")) return ok({ status: { video_status: "ready" }, picture: "https://t.example/p.jpg" });
    if (url.includes("/act_123?")) return ok({ currency: "USD", account_status: 1 });
    if (url.endsWith("/act_123/campaigns")) return ok(body.includes("validate_only") ? { success: true } : { id: "c100" });
    if (url.endsWith("/act_123/adsets")) {
      return failAdSet ? new Response(JSON.stringify({ error: { message: "bad adset", code: 100 } }), { status: 400 }) : ok({ id: "s200" });
    }
    if (url.endsWith("/act_123/adcreatives")) return ok({ id: "cr300" });
    if (url.endsWith("/act_123/ads")) return ok({ id: "ad400" });
    if (/\/(c100|s200|ad400)$/.test(url)) return ok({ success: true });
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

async function newCampaign(userId: string, over: { category?: string; radius?: number; zips?: string[] } = {}) {
  const addr = JSON.stringify({ street: "1 Main St", city: "Newark", state: "NJ", postalCode: "07102" });
  const housing = (over.category ?? "").toLowerCase().includes("real");
  const r = await pg.query<{ id: string }>(
    `insert into campaigns (user_id, name, business_name, business_category, landing_url, target_zip_codes, radius_miles, target_address, daily_budget_cents)
     values ($1, 'Test', 'Biz', $2, 'https://biz.example', $3, $4, $5::jsonb, 1500) returning id`,
    [userId, over.category ?? "Software", housing ? [] : (over.zips ?? ["10001"]), over.radius ?? 15, housing ? addr : null],
  );
  const id = r.rows[0]!.id;
  await pg.query(
    `insert into creatives (campaign_id, aspect_ratio, render_status, video_key) values ($1, '9:16', 'ready', 'k/v.mp4')`,
    [id],
  );
  return id;
}

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  // 0055 and 0056 are additive and idempotent: a second run must be a no-op.
  await pg.exec(readFileSync(join(dir, "0055_meta_ads.sql"), "utf8"));
  await pg.exec(readFileSync(join(dir, "0056_meta_managed.sql"), "utf8"));
  holder.db = drizzle(pg, { schema });
  adminId = await newUser("admin@x.test", "admin");
  customerId = await newUser("shop@x.test", "advertiser");
  internalId = await newUser("rsvp@3pandalabs.test", "advertiser", true);
  sign = (await import("../auth/jwt.js")).signAccessToken;
  const { authPlugin } = await import("../auth/plugin.js");
  const { metaAdsRoutes } = await import("./metaAds.js");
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

const envKeys = ["META_ADS_MODE", "META_ADS_ACCESS_TOKEN", "META_ADS_AD_ACCOUNT_ID", "META_ADS_PAGE_ID"];
function enable() {
  process.env.META_ADS_MODE = "admin";
  process.env.META_ADS_ACCESS_TOKEN = "tok-secret-value";
  process.env.META_ADS_AD_ACCOUNT_ID = "123";
  process.env.META_ADS_PAGE_ID = "456";
}

beforeEach(() => {
  calls.length = 0;
  process.env.META_VIDEO_POLL_MS = "1";
});
afterEach(() => {
  for (const k of envKeys) delete process.env[k];
  vi.unstubAllGlobals();
});

const call = (method: "GET" | "POST", url: string, token: string, payload?: unknown) =>
  app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload: payload as object } : {}) });
const admin = () => sign({ sub: adminId, role: "admin" });

describe("gating", () => {
  it("rejects anonymous and non-admin callers", async () => {
    const id = await newCampaign(internalId);
    expect((await app.inject({ method: "GET", url: `/campaigns/${id}/meta` })).statusCode).toBe(401);
    const res = await call("GET", `/campaigns/${id}/meta`, sign({ sub: customerId, role: "advertiser" }));
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("admin_role_required");
  });

  it("an advertiser token claiming role=admin still fails the database check", async () => {
    const id = await newCampaign(internalId);
    const res = await call("POST", `/campaigns/${id}/meta/validate`, sign({ sub: customerId, role: "admin" }));
    expect(res.statusCode).toBe(403);
  });

  it("answers meta_ads_not_enabled when the flag is off", async () => {
    const id = await newCampaign(internalId);
    const res = await call("GET", `/campaigns/${id}/meta`, admin());
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("meta_ads_not_enabled");
    expect((await call("GET", "/meta-ads/status", admin())).json()).toEqual({ enabled: false });
  });

  it("answers meta_ads_not_configured when the token is missing", async () => {
    process.env.META_ADS_MODE = "admin";
    const id = await newCampaign(internalId);
    const res = await call("POST", `/campaigns/${id}/meta/draft`, admin());
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe("meta_ads_not_configured");
  });

  it("status is enabled only for admins", async () => {
    enable();
    expect((await call("GET", "/meta-ads/status", admin())).json()).toEqual({ enabled: true, mode: "admin", allowed: true, admin: true, configured: true });
    expect((await call("GET", "/meta-ads/status", sign({ sub: customerId, role: "advertiser" }))).json()).toEqual({ enabled: false });
  });

  it("hides a customer's campaign from the admin (404)", async () => {
    enable();
    const id = await newCampaign(customerId);
    expect((await call("POST", `/campaigns/${id}/meta/validate`, admin())).statusCode).toBe(404);
  });
});

describe("validate", () => {
  it("creates nothing and reports a clean campaign", async () => {
    enable();
    const f = metaFetch();
    vi.stubGlobal("fetch", f);
    const id = await newCampaign(internalId);
    const res = await call("POST", `/campaigns/${id}/meta/validate`, admin());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, metaCheck: "passed", housing: false });
    expect(calls.some((c) => c.url.endsWith("/adsets") || c.url.includes("/advideos"))).toBe(false);
    expect(calls.find((c) => c.url.endsWith("/campaigns"))!.body).toContain("validate_only");
    expect(JSON.stringify(res.json())).not.toContain("tok-secret-value");
  });

  it("refuses a housing radius under 15 miles without calling Meta", async () => {
    enable();
    const f = metaFetch();
    vi.stubGlobal("fetch", f);
    const id = await newCampaign(internalId, { category: "Real estate", radius: 10 });
    const res = await call("POST", `/campaigns/${id}/meta/validate`, admin());
    expect(res.json().ok).toBe(false);
    expect(res.json().issues[0].code).toBe("radius_below_housing_minimum");
    expect(f).not.toHaveBeenCalled();
  });
});

describe("draft, go-live, pause", () => {
  it("creates paused objects once, then refuses duplicates", async () => {
    enable();
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId);
    const res = await call("POST", `/campaigns/${id}/meta/draft`, admin());
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "paused", ids: { campaign: "c100", adSet: "s200", ad: "ad400" } });
    const creates = calls.filter((c) => c.method === "POST" && /\/act_123\/(campaigns|adsets|adcreatives|ads)$/.test(c.url));
    for (const c of creates) expect(c.body).not.toContain('"ACTIVE"');
    const again = await call("POST", `/campaigns/${id}/meta/draft`, admin());
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe("meta_already_drafted");
    const [row] = (await pg.query<{ status: string }>(`select status from campaigns where id = $1`, [id])).rows;
    expect(row!.status).toBe("draft"); // campaigns.status is untouched
    const [cr] = (await pg.query<{ meta_video_id: string }>(`select meta_video_id from creatives where campaign_id = $1`, [id])).rows;
    expect(cr!.meta_video_id).toBe("vid1");
  });

  it("go-live needs a draft and the explicit confirm, pause stops it", async () => {
    enable();
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId);
    expect((await call("POST", `/campaigns/${id}/meta/go-live`, admin(), { confirm: true })).json().error).toBe("meta_not_drafted");
    await call("POST", `/campaigns/${id}/meta/draft`, admin());
    expect((await call("POST", `/campaigns/${id}/meta/go-live`, admin(), { confirm: false })).statusCode).toBe(400);
    expect((await call("POST", `/campaigns/${id}/meta/go-live`, admin())).statusCode).toBe(400);
    const live = await call("POST", `/campaigns/${id}/meta/go-live`, admin(), { confirm: true });
    expect(live.json().status).toBe("live");
    expect((await call("POST", `/campaigns/${id}/meta/go-live`, admin(), { confirm: true })).json().error).toBe("meta_already_live");
    expect((await call("POST", `/campaigns/${id}/meta/pause`, admin())).json().status).toBe("paused");
    const get = await call("GET", `/campaigns/${id}/meta`, admin());
    expect(get.json()).toMatchObject({ status: "paused", billing: "internal" });
  });

  it("resumes after a failure without duplicating the campaign", async () => {
    enable();
    vi.stubGlobal("fetch", metaFetch(true));
    const id = await newCampaign(internalId);
    const bad = await call("POST", `/campaigns/${id}/meta/draft`, admin());
    expect(bad.statusCode).toBe(502);
    expect(bad.json().error).toBe("meta_api_error");
    vi.stubGlobal("fetch", metaFetch());
    calls.length = 0;
    const ok = await call("POST", `/campaigns/${id}/meta/draft`, admin());
    expect(ok.statusCode).toBe(200);
    expect(calls.filter((c) => c.url.endsWith("/act_123/campaigns"))).toHaveLength(0);
  });

  it("refuses to draft an invalid housing campaign", async () => {
    enable();
    vi.stubGlobal("fetch", metaFetch());
    const id = await newCampaign(internalId, { category: "Real estate", radius: 5 });
    const res = await call("POST", `/campaigns/${id}/meta/draft`, admin());
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("meta_validation_failed");
  });
});

describe("internal accounts (META_ADS_MODE=internal)", () => {
  const internalUser = () => sign({ sub: internalId, role: "advertiser" });
  const setMode = (m: string) => {
    enable();
    process.env.META_ADS_MODE = m;
  };

  it("an internal non-admin may use Meta on their OWN campaign only in internal mode", async () => {
    vi.stubGlobal("fetch", metaFetch());
    const own = await newCampaign(internalId);
    setMode("internal");
    expect((await call("GET", "/meta-ads/status", internalUser())).json()).toEqual({ enabled: true, mode: "internal", allowed: true, admin: false, configured: true });
    expect((await call("GET", `/campaigns/${own}/meta`, internalUser())).statusCode).toBe(200);
    // Admin tooling is refused to internal viewers; they send for approval instead.
    expect((await call("POST", `/campaigns/${own}/meta/validate`, internalUser())).statusCode).toBe(403);
    // not someone else's, not an admin's, not a customer's
    const customers = await newCampaign(customerId);
    const adminsOwn = await newCampaign(adminId);
    expect((await call("GET", `/campaigns/${customers}/meta`, internalUser())).statusCode).toBe(404);
    expect((await call("GET", `/campaigns/${adminsOwn}/meta`, internalUser())).statusCode).toBe(404);
  });

  it("is refused in admin mode and when off", async () => {
    const own = await newCampaign(internalId);
    setMode("admin");
    expect((await call("GET", `/campaigns/${own}/meta`, internalUser())).statusCode).toBe(403);
    expect((await call("GET", "/meta-ads/status", internalUser())).json()).toEqual({ enabled: false });
    setMode("off");
    expect((await call("GET", `/campaigns/${own}/meta`, internalUser())).statusCode).toBe(403);
  });

  it("a customer is always refused, and an un-marked internal account is refused", async () => {
    const own = await newCampaign(customerId);
    setMode("internal");
    expect((await call("GET", `/campaigns/${own}/meta`, sign({ sub: customerId, role: "advertiser" }))).statusCode).toBe(403);
    const other = await newUser("was-internal@x.test", "advertiser", true);
    const c = await newCampaign(other);
    expect((await call("GET", `/campaigns/${c}/meta`, sign({ sub: other, role: "advertiser" }))).statusCode).toBe(200);
    await pg.query(`update users set is_internal = false where id = $1`, [other]);
    expect((await call("GET", `/campaigns/${c}/meta`, sign({ sub: other, role: "advertiser" }))).statusCode).toBe(403);
  });

  it("admin reach is unchanged in internal mode", async () => {
    setMode("internal");
    const c = await newCampaign(internalId);
    expect((await call("GET", `/campaigns/${c}/meta`, admin())).statusCode).toBe(200);
    const cust = await newCampaign(customerId);
    expect((await call("GET", `/campaigns/${cust}/meta`, admin())).statusCode).toBe(404);
  });
});
