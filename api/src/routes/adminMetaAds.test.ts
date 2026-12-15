// GET /admin/meta-ads-summary through Fastify against PGlite: Meta ads totals per
// campaign and per day for the org admin site's Traffic & stats view.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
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

vi.mock("../auth/adminAccess.js", () => ({
  requireAdminOrAnalyticsToken: async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.headers["x-test-admin"] !== "1") return reply.code(403).send({ error: "admin_role_required" });
  },
}));

let app: FastifyInstance;
let pg: PGlite;
const get = (q = "", admin = true) =>
  app.inject({ method: "GET", url: `/admin/meta-ads-summary${q}`, headers: admin ? { "x-test-admin": "1" } : {} });

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort())
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  holder.db = drizzle(pg, { schema });
  const { adminMetaAdsRoutes } = await import("./adminMetaAds.js");
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(adminMetaAdsRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
});

describe("GET /admin/meta-ads-summary", () => {
  it("refuses a non-admin: 403, no data", async () => {
    const r = await get("", false);
    expect(r.statusCode).toBe(403);
    expect(r.json()).toEqual({ error: "admin_role_required" });
  });

  it("rejects a bad range", async () => {
    expect((await get("?from=2026-13-01")).statusCode).toBe(400);
    expect((await get("?from=2024-01-01&to=2026-01-01")).statusCode).toBe(400);
  });

  it("totals per campaign and per day, counts real sign-ups only", async () => {
    const uid = async (email: string) =>
      (await pg.query<{ id: string }>(
        `insert into users (email, password_hash, role, is_internal, internal_label, marked_test) values ($1,'x','advertiser', true, 'sitevault', false) returning id`,
        [email],
      )).rows[0]!.id;
    const owner = await uid("owner@x.test");
    const camp = (await pg.query<{ id: string }>(
      `insert into campaigns (user_id, name, business_name, business_category, target_zip_codes, daily_budget_cents, currency_code, status, meta_status)
       values ($1, 'c', 'SiteVault ad', 'Software', '{10001}', 500, 'USD', 'draft', 'live') returning id`, [owner])).rows[0]!.id;
    await pg.query(`insert into meta_ad_daily_metrics (campaign_id, date, impressions, reach, link_clicks, spend_micros) values
      ($1, '2026-12-10', 1000, 800, 20, 5000000), ($1, '2026-12-11', 500, 400, 10, 2500000), ($1, '2026-11-01', 9, 9, 9, 9000000)`, [camp]);
    const real = (await pg.query<{ id: string }>(`insert into users (email, password_hash, role, signup_campaign_id, created_at) values ('r@x.test','x','advertiser',$1,'2026-12-10T12:00:00Z') returning id`, [camp])).rows[0]!.id;
    await pg.query(`insert into users (email, password_hash, role, signup_campaign_id, marked_test, created_at) values ('t@x.test','x','advertiser',$1,true,'2026-12-10T12:00:00Z')`, [camp]);
    void real;

    const r = await get("?from=2026-12-01&to=2026-12-15");
    expect(r.statusCode).toBe(200);
    const body = r.json() as any;
    expect(body.campaigns).toHaveLength(1);
    expect(body.campaigns[0]).toMatchObject({
      businessName: "SiteVault ad", label: "sitevault", metaStatus: "live",
      impressions: 1500, reach: 1200, linkClicks: 30, spend: 7.5, signups: 1,
    });
    expect(body.campaigns[0].costPerLinkClick).toBeCloseTo(0.25);
    expect(body.campaigns[0].costPerSignup).toBeCloseTo(7.5);
    expect(body.byDay.map((d: any) => d.day)).toEqual(["2026-12-10", "2026-12-11"]);
    expect(body.totals).toMatchObject({ spend: 7.5, linkClicks: 30, impressions: 1500, signups: 1 });
    expect(JSON.stringify(body)).not.toMatch(/@x\.test/);
  });

  it("empty range is empty, no division by zero", async () => {
    const r = await get("?from=2025-01-01&to=2025-01-02");
    expect(r.json()).toMatchObject({ campaigns: [], byDay: [], totals: { spend: 0, costPerLinkClick: null } });
  });
});
