// Admin read access to internal accounts' campaigns (lib/ownership loadCampaignForViewer)
// and GET /admin/internal-campaigns, through Fastify against PGlite.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
vi.mock("../plugins/r2.js", () => ({ getObjectBytes: async () => Buffer.from("x"), presignDownload: async () => "https://r2.invalid/u" }));

let app: FastifyInstance;
let pg: PGlite;
let sign: (p: { sub: string; role: "admin" | "advertiser" }) => string;
let adminId: string;
let otherAdminId: string;
let customerId: string;
let otherCustomerId: string;
let internalId: string;
let internalCampaign: string;
let customerCampaign: string;
let adminOwnCampaign: string;

async function newUser(email: string, role: "admin" | "advertiser", internal = false, label: string | null = null) {
  const r = await pg.query<{ id: string }>(
    `insert into users (email, password_hash, role, is_internal, internal_label) values ($1, 'x', $2, $3, $4) returning id`,
    [email, role, internal, label],
  );
  return r.rows[0]!.id;
}
async function newCampaign(userId: string, name = "Camp") {
  const r = await pg.query<{ id: string }>(
    `insert into campaigns (user_id, name, business_name, business_category, landing_url, target_zip_codes, radius_miles, daily_budget_cents)
     values ($1, $2, 'Biz', 'Software', 'https://biz.example', '{10001}', 15, 1500) returning id`,
    [userId, name],
  );
  return r.rows[0]!.id;
}
const get = (url: string, sub?: string, role: "admin" | "advertiser" = "advertiser") =>
  app.inject({ method: "GET", url, headers: sub ? { authorization: `Bearer ${sign({ sub, role })}` } : {} });

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  holder.db = drizzle(pg, { schema });
  adminId = await newUser("admin@x.test", "admin");
  otherAdminId = await newUser("admin2@x.test", "admin");
  customerId = await newUser("shop@x.test", "advertiser");
  otherCustomerId = await newUser("shop2@x.test", "advertiser");
  internalId = await newUser("advault@3pandalabs.test", "advertiser", true, "AdVault");
  internalCampaign = await newCampaign(internalId, "AdVault - Plumber");
  customerCampaign = await newCampaign(customerId, "Shop");
  adminOwnCampaign = await newCampaign(otherAdminId, "Admin own");
  sign = (await import("../auth/jwt.js")).signAccessToken;
  const { authPlugin } = await import("../auth/plugin.js");
  const { campaignRoutes } = await import("./campaigns.js");
  const { creativeRoutes } = await import("./creatives.js");
  const { adminInternalCampaignRoutes } = await import("./adminInternalCampaigns.js");
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(authPlugin);
  await app.register(campaignRoutes);
  await app.register(creativeRoutes);
  await app.register(adminInternalCampaignRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
});

describe("campaign read access", () => {
  it("owner reads their own campaign, no internalView", async () => {
    const res = await get(`/campaigns/${customerCampaign}`, customerId);
    expect(res.statusCode).toBe(200);
    expect(res.json().internalView).toBeNull();
  });

  it("admin reads an internal account's campaign and creatives list, with the owner label", async () => {
    const res = await get(`/campaigns/${internalCampaign}`, adminId, "admin");
    expect(res.statusCode).toBe(200);
    expect(res.json().internalView).toEqual({ ownerLabel: "AdVault" });
    expect((await get(`/campaigns/${internalCampaign}/creatives`, adminId, "admin")).statusCode).toBe(200);
  });

  it("admin cannot read a non-internal customer's campaign", async () => {
    expect((await get(`/campaigns/${customerCampaign}`, adminId, "admin")).statusCode).toBe(404);
    expect((await get(`/campaigns/${adminOwnCampaign}`, adminId, "admin")).statusCode).toBe(404);
  });

  it("a customer cannot read someone else's or an internal campaign", async () => {
    expect((await get(`/campaigns/${customerCampaign}`, otherCustomerId)).statusCode).toBe(404);
    expect((await get(`/campaigns/${internalCampaign}`, otherCustomerId)).statusCode).toBe(404);
    expect((await get(`/campaigns/${internalCampaign}/creatives`, otherCustomerId)).statusCode).toBe(404);
  });

  it("a token that still says admin but whose DB role was demoted is refused", async () => {
    expect((await get(`/campaigns/${internalCampaign}`, customerId, "admin")).statusCode).toBe(404);
  });

  it("an admin in test-as-customer mode is refused", async () => {
    await pg.query(`update users set test_as_customer = true where id = $1`, [adminId]);
    expect((await get(`/campaigns/${internalCampaign}`, adminId, "admin")).statusCode).toBe(404);
    await pg.query(`update users set test_as_customer = false where id = $1`, [adminId]);
    expect((await get(`/campaigns/${internalCampaign}`, adminId, "admin")).statusCode).toBe(200);
  });

  it("write endpoints stay owner-only for an admin on an internal campaign", async () => {
    const h = { authorization: `Bearer ${sign({ sub: adminId, role: "admin" })}` };
    const patch = await app.inject({ method: "PATCH", url: `/campaigns/${internalCampaign}`, headers: h, payload: { name: "x" } });
    expect(patch.statusCode).toBe(404);
    const del = await app.inject({ method: "DELETE", url: `/campaigns/${internalCampaign}`, headers: h });
    expect(del.statusCode).toBe(404);
    const redo = await app.inject({ method: "POST", url: `/campaigns/${internalCampaign}/creatives/generate`, headers: h, payload: {} });
    expect([400, 404]).toContain(redo.statusCode);
    const [{ name }] = (await pg.query<{ name: string }>(`select name from campaigns where id = $1`, [internalCampaign])).rows;
    expect(name).toBe("AdVault - Plumber");
  });
});

describe("GET /admin/internal-campaigns", () => {
  it("401 anonymous, 403 non-admin, 403 demoted admin token", async () => {
    expect((await get("/admin/internal-campaigns")).statusCode).toBe(401);
    expect((await get("/admin/internal-campaigns", customerId)).statusCode).toBe(403);
    expect((await get("/admin/internal-campaigns", customerId, "admin")).statusCode).toBe(403);
  });

  it("lists only internal-owned campaigns for an admin", async () => {
    const res = await get("/admin/internal-campaigns", adminId, "admin");
    expect(res.statusCode).toBe(200);
    const list = res.json().campaigns as { id: string; owner: string; youtubeLaunched: boolean; metaStatus: string | null }[];
    expect(list.map((c) => c.id)).toEqual([internalCampaign]);
    expect(list[0]).toMatchObject({ owner: "AdVault", youtubeLaunched: false, metaStatus: null });
  });
});
