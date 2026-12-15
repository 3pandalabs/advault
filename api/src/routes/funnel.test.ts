// Funnel by traffic source (2026-12-15, migration 0057): POST /track/landing
// counts landings by utm tags (no IP / UA stored), POST /auth/register keeps
// first-touch utm on the user, GET /admin/funnel is admin only and leaves out
// admins, internal and test accounts.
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

vi.mock("../auth/plugin.js", () => ({
  requireAuth: async (req: FastifyRequest, reply: FastifyReply) => {
    const id = req.headers["x-test-user"];
    if (typeof id !== "string") return reply.code(401).send({ error: "unauthorized" });
    (req as FastifyRequest & { userId?: string }).userId = id;
    req.userRole = "advertiser";
  },
  requireAdmin: async (_req: FastifyRequest, reply: FastifyReply) => {
    reply.code(403).send({ error: "admin_role_required" });
  },
}));

vi.mock("../auth/adminAccess.js", () => ({
  requireAdminOrAnalyticsToken: async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.headers["x-test-admin"] !== "1") return reply.code(403).send({ error: "admin_role_required" });
  },
}));

let app: FastifyInstance;
let pg: PGlite;

const sqlOf = (dir: string, f: string) => readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", "");
const landing = (payload: object, ip = "203.0.113.1") =>
  app.inject({ method: "POST", url: "/track/landing", payload, remoteAddress: ip });
const funnel = (q = "", admin = true) =>
  app.inject({ method: "GET", url: `/admin/funnel${q}`, headers: admin ? { "x-test-admin": "1" } : {} });
const reg = (email: string, utm?: object) =>
  app.inject({ method: "POST", url: "/auth/register", payload: { email, password: "long-enough-pw", ...(utm ? { utm } : {}) } });
const today = new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(sqlOf(dir, f));
  await pg.exec(sqlOf(dir, "0057_utm_funnel.sql")); // idempotent: runs at every start
  holder.db = drizzle(pg, { schema });
  const { funnelRoutes } = await import("./funnel.js");
  const { authRoutes } = await import("./auth.js");
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(funnelRoutes);
  await app.register(authRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
});

describe("POST /track/landing", () => {
  it("counts per day/source/medium/campaign, normalised, always 204", async () => {
    expect((await landing({ source: "Facebook", medium: "paid", campaign: "Dec-Promo" })).statusCode).toBe(204);
    expect((await landing({ source: "facebook", medium: "paid", campaign: "dec-promo" })).statusCode).toBe(204);
    expect((await landing({ source: "<script>", campaign: "x".repeat(200) })).statusCode).toBe(204); // junk: ignored
    expect((await landing({})).statusCode).toBe(204);
    const rows = await pg.query<{ utm_source: string; utm_campaign: string; visits: number }>(
      `select utm_source, utm_campaign, visits from utm_site_visits`,
    );
    expect(rows.rows).toEqual([{ utm_source: "facebook", utm_campaign: "dec-promo", visits: 2 }]);
  });

  it("stores no IP or user agent", async () => {
    const cols = await pg.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_name = 'utm_site_visits' order by column_name`,
    );
    expect(cols.rows.map((c) => c.column_name)).toEqual(["day", "utm_campaign", "utm_medium", "utm_source", "visits"]);
  });

  it("rate-limits one IP (still 204)", async () => {
    for (let i = 0; i < 40; i++) await landing({ source: "limited" }, "198.51.100.9");
    const r = await pg.query<{ visits: number }>(`select visits from utm_site_visits where utm_source = 'limited'`);
    expect(r.rows[0]!.visits).toBe(30);
  });
});

describe("GET /admin/funnel", () => {
  it("refuses a customer (no admin session): 403, no data", async () => {
    const r = await funnel("", false);
    expect(r.statusCode).toBe(403);
    expect(r.json()).toEqual({ error: "admin_role_required" });
  });

  it("walks visits -> sign-ups -> campaign -> ad -> payment, customers only", async () => {
    const ins = async (email: string, extra = "") =>
      (await pg.query<{ id: string }>(`insert into users (email, password_hash, role, signup_utm_source, signup_utm_campaign ${extra ? "," + extra.split("=")[0] : ""})
        values ($1, 'x', 'advertiser', 'tiktok', 'launch' ${extra ? "," + extra.split("=")[1] : ""}) returning id`, [email])).rows[0]!.id;
    expect((await reg("a@x.test", { source: "TikTok", medium: "Social", campaign: "Launch" })).statusCode).toBe(201);
    expect((await reg("b@x.test", { source: "tiktok", campaign: "launch" })).statusCode).toBe(201);
    expect((await reg("c@x.test")).statusCode).toBe(201);
    const a = (await pg.query<{ id: string; m: string }>(`select id, signup_utm_medium as m from users where email = 'a@x.test'`)).rows[0]!;
    expect(a.m).toBe("social");
    const internal = await ins("int@x.test", "is_internal=true");
    const marked = await ins("test@x.test", "marked_test=true");
    const adminId = (await pg.query<{ id: string }>(`insert into users (email, password_hash, role, signup_utm_source) values ('adm@x.test','x','admin','tiktok') returning id`)).rows[0]!.id;
    void internal; void marked; void adminId;

    const camp = (await pg.query<{ id: string }>(
      `insert into campaigns (user_id, name, business_name, business_category, target_zip_codes, daily_budget_cents, currency_code, status)
       values ($1, 'c', 'Joe', 'Plumbing', '{10001}', 500, 'USD', 'draft') returning id`, [a.id])).rows[0]!.id;
    await pg.query(`insert into creatives (campaign_id, aspect_ratio, render_status) values ($1, '9:16', 'ready')`, [camp]);
    await pg.query(
      `insert into purchases (user_id, campaign_id, add_on_key, sku, currency_code, amount_minor, provider, status)
       values ($1, $2, 'k', 'new_ad', 'USD', 1000, 'stripe', 'paid')`, [a.id, camp]);

    const r = await funnel(`?from=${today}&to=${today}`);
    expect(r.statusCode).toBe(200);
    const body = r.json() as { rows: Record<string, unknown>[]; bySource: Record<string, unknown>[] };
    const tiktok = body.rows.find((x) => x.source === "tiktok")!;
    expect(tiktok).toMatchObject({ signups: 2, firstCampaign: 1, firstAd: 1, firstPayment: 1 });
    expect(body.rows.find((x) => x.source === "")).toMatchObject({ signups: 1, firstPayment: 0 });
    const fb = body.rows.find((x) => x.source === "facebook")!;
    expect(fb).toMatchObject({ visits: 2, signups: 0 });
    expect(body.bySource.length).toBe(body.rows.length);
  });

  it("rejects a bad or oversized range", async () => {
    expect((await funnel("?from=2026-13-01")).statusCode).toBe(400);
    expect((await funnel("?from=2024-01-01&to=2026-01-01")).statusCode).toBe(400);
    expect((await funnel("?from=2026-02-02&to=2026-01-01")).statusCode).toBe(400);
  });
});
