// First-party funnel events (2026-12-26, migration 0063): POST /events allow-list,
// 2 KB cap, batch limit, GPC/DNT drop, no PII keys, user_id only from a valid
// token, and GET /admin/funnel-events aggregation.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { coarseClient, dropOff, optedOut, relativeSeconds } from "../lib/funnelEvents/policy.js";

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
let userId: string;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
let ipN = 0;
const post = (payload: unknown, headers: Record<string, string> = {}, ip?: string) =>
  app.inject({
    method: "POST",
    url: "/events",
    payload: payload as object,
    headers,
    remoteAddress: ip ?? `203.0.113.${(ipN++ % 200) + 1}`,
  });
const count = async () => Number((await pg.query<{ n: number }>("select count(*)::int as n from funnel_events")).rows[0]!.n);

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort())
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  holder.db = drizzle(pg, { schema });
  userId = (await pg.query<{ id: string }>(`insert into users (email, password_hash, role) values ('u@x.test','x','advertiser') returning id`)).rows[0]!.id;

  const { funnelEventRoutes } = await import("./funnelEvents.js");
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.addHook("onRequest", async (req) => {
    const u = req.headers["x-test-user"];
    if (typeof u === "string") req.userId = u;
    if (req.headers["x-test-role"] === "admin") req.userRole = "admin";
  });
  await app.register(funnelEventRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
});

describe("POST /events", () => {
  it("stores allow-listed events with coarse device only", async () => {
    const r = await post(
      {
        anonId: A,
        events: [
          { event: "landing_view" },
          { event: "lookup_result", props: { found: true } },
          { event: "wizard_step_view", step: 2 },
          { event: "wizard_validation_blocked", step: 3, props: { field: "daily_budget" } },
          { event: "client_error", props: { where: "wizard", code: "upload_failed" } },
        ],
      },
      { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17) AppleWebKit Safari/605.1" },
    );
    expect(r.statusCode).toBe(204);
    const rows = (await pg.query<{ event: string; step: string | null; device: string; browser: string; user_id: string | null }>(
      "select * from funnel_events order by created_at, event",
    )).rows;
    expect(rows).toHaveLength(5);
    expect(rows.every((x) => x.device === "mobile" && x.browser === "safari" && x.user_id === null)).toBe(true);
    expect(rows.find((x) => x.event === "wizard_step_view")?.step).toBe("2");
  });

  it("accepts the sendBeacon text/plain body", async () => {
    const before = await count();
    const r = await app.inject({
      method: "POST",
      url: "/events",
      headers: { "content-type": "text/plain;charset=UTF-8" },
      payload: JSON.stringify({ anonId: B, events: [{ event: "signup_view" }] }),
      remoteAddress: "198.51.100.9",
    });
    expect(r.statusCode).toBe(204);
    expect(await count()).toBe(before + 1);
  });

  it("rejects unknown events, unknown prop keys, PII-looking values and extra keys", async () => {
    const before = await count();
    const bad = [
      { anonId: A, events: [{ event: "page_clicked" }] },
      { anonId: A, events: [{ event: "landing_view", props: { email: "a@b.com" } }] },
      { anonId: A, events: [{ event: "signup_error", props: { code: "a@b.com" } }] },
      { anonId: A, events: [{ event: "signup_error", props: { code: "Joe's Plumbing" } }] },
      { anonId: A, events: [{ event: "signup_error", props: { name: "x" } }] },
      { anonId: A, events: [{ event: "lookup_result", props: { found: "yes", placeId: "ChIJ123" } }] },
      { anonId: A, events: [{ event: "onboarding_choice", props: { path: "somewhere else" } }] },
      { anonId: A, events: [{ event: "wizard_step_view" }] },
      { anonId: A, events: [{ event: "landing_view", step: 1 }] },
      { anonId: A, email: "a@b.com", events: [{ event: "landing_view" }] },
      { anonId: "not-a-uuid", events: [{ event: "landing_view" }] },
      { anonId: A, events: [] },
    ];
    for (const b of bad) expect((await post(b)).statusCode, JSON.stringify(b)).toBe(400);
    expect(await count()).toBe(before);
  });

  it("caps the batch at 10 events and the body at 2 KB", async () => {
    const before = await count();
    const eleven = { anonId: A, events: Array.from({ length: 11 }, () => ({ event: "landing_view" })) };
    expect((await post(eleven)).statusCode).toBe(400);
    const ten = { anonId: A, events: Array.from({ length: 10 }, () => ({ event: "landing_view" })) };
    expect((await post(ten)).statusCode).toBe(204);
    expect(await count()).toBe(before + 10);
    const big = { anonId: A, events: [{ event: "landing_view" }], pad: "x".repeat(3000) };
    expect((await post(big)).statusCode).toBe(413);
  });

  it("drops events when Sec-GPC or DNT is set", async () => {
    const before = await count();
    expect((await post({ anonId: A, events: [{ event: "landing_view" }] }, { "sec-gpc": "1" })).statusCode).toBe(204);
    expect((await post({ anonId: A, events: [{ event: "landing_view" }] }, { dnt: "1" })).statusCode).toBe(204);
    expect(await count()).toBe(before);
  });

  it("does not count admin sessions", async () => {
    const before = await count();
    expect((await post({ anonId: A, events: [{ event: "landing_view" }] }, { "x-test-role": "admin" })).statusCode).toBe(204);
    expect(await count()).toBe(before);
  });

  it("attaches user_id only when a token set req.userId", async () => {
    await post({ anonId: B, events: [{ event: "onboarding_view" }] }, { "x-test-user": userId });
    const r = await pg.query<{ user_id: string | null }>("select user_id from funnel_events where event='onboarding_view'");
    expect(r.rows[0]!.user_id).toBe(userId);
  });

  it("rate limits per IP", async () => {
    const body = { anonId: A, events: [{ event: "landing_view" }] };
    let last = 204;
    for (let i = 0; i < 125; i++) last = (await post(body, {}, "192.0.2.77")).statusCode;
    expect(last).toBe(429);
  });
});

describe("GET /admin/funnel-events", () => {
  it("is admin only", async () => {
    expect((await app.inject({ method: "GET", url: "/admin/funnel-events" })).statusCode).toBe(403);
  });

  it("returns per-day counts, step drop-off and anonymous session timelines", async () => {
    const r = await app.inject({ method: "GET", url: "/admin/funnel-events", headers: { "x-test-admin": "1" } });
    expect(r.statusCode).toBe(200);
    const j = r.json();
    const lv = j.dropOff.find((d: { key: string }) => d.key === "landing_view");
    expect(lv.sessions).toBe(1); // only A saw landing
    expect(j.dropOff.find((d: { key: string }) => d.key === "wizard_step_view:2").sessions).toBe(1);
    expect(j.perDay.find((d: { event: string }) => d.event === "landing_view").events).toBeGreaterThan(10);
    expect(j.sessions.length).toBe(2);
    const text = JSON.stringify(j.sessions);
    expect(text).not.toContain(A);
    expect(text).not.toContain(userId);
    expect(text).toContain("signed-in:");
    expect((await app.inject({ method: "GET", url: "/admin/funnel-events?from=bad", headers: { "x-test-admin": "1" } })).statusCode).toBe(400);
  });
});

describe("policy helpers", () => {
  it("coarseClient keeps only classes", () => {
    expect(coarseClient("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537")).toEqual({ device: "desktop", browser: "chrome" });
    expect(coarseClient("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537")).toEqual({ device: "mobile", browser: "chrome" });
    expect(coarseClient(undefined)).toEqual({ device: "unknown", browser: "other" });
  });
  it("optedOut reads GPC and DNT", () => {
    expect(optedOut({ "sec-gpc": "1" })).toBe(true);
    expect(optedOut({ dnt: "1" })).toBe(true);
    expect(optedOut({ dnt: "0" })).toBe(false);
  });
  it("dropOff computes ratios and tolerates a zero base", () => {
    const rows = dropOff(["a", "b", "c"], new Map([["a", 10], ["b", 5]]));
    expect(rows.map((r) => r.ofFirst)).toEqual([100, 50, 0]);
    expect(rows.map((r) => r.ofPrev)).toEqual([null, 50, 0]);
    expect(dropOff(["a", "b"], new Map())[1]!.ofFirst).toBeNull();
  });
  it("relativeSeconds", () => {
    const t = new Date("2026-12-26T10:00:00Z");
    expect(relativeSeconds(t, new Date(t.getTime() + 12_000))).toBe("+12s");
    expect(relativeSeconds(t, new Date(t.getTime() + 600_000))).toBe("+10m");
  });
});
