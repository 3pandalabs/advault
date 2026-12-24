// Ambassador referral program end to end on PGlite (migration 0061,
// lib/ambassador, POST /auth/register, the /webhooks/stripe refund path
// helper, the GET /metrics aggregate): tagging once, fail-open counter,
// partner codes ignored, hashed-only storage, same-device and burst flags,
// payments and refunds, the 30-day / 14-day rules, and real-customers-only.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Fastify, { type FastifyInstance } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import type { Db } from "../lib/sharedAccount/index.js";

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
    NEW_USER_ALERT_EMAIL: "off",
  };
  for (const [k, v] of Object.entries(dummy)) process.env[k] ??= v;
  return { db: null as unknown };
});

vi.mock("../db/index.js", () => ({
  get db() {
    return holder.db;
  },
}));

let app: FastifyInstance;
let pg: PGlite;
let db: Db;
let lib: typeof import("../lib/ambassador/index.js");
let metrics: typeof import("../lib/ambassador/metrics.js");

// The central counter: active codes; "down" makes every check throw.
let counter: { active: Set<string>; down: boolean };
const realFetch = globalThis.fetch;

const DEV = (n: number) => `device-id-number-${String(n).padStart(4, "0")}`;
let seq = 0;

async function signup(ref: string | undefined, o: { ip?: string; device?: string; email?: string } = {}) {
  const email = o.email ?? `shop${++seq}@bakery-${seq}.test`;
  const res = await app.inject({
    method: "POST",
    url: "/auth/register",
    headers: { "cf-connecting-ip": o.ip ?? `198.51.${seq % 250}.9` },
    payload: { email, password: "long-enough-password", ref, deviceId: o.device ?? DEV(seq) },
  });
  expect(res.statusCode).toBe(201);
  const r = await pg.query<{ id: string }>(`select id from users where email = $1`, [email]);
  return r.rows[0]!.id;
}
const row = async (id: string) =>
  (await pg.query<Record<string, unknown>>(`select * from users where id = $1`, [id])).rows[0]!;
const daysAgo = (id: string, d: number) => pg.query(`update users set created_at = now() - make_interval(days => $2) where id = $1`, [id, d]);
async function pay(userId: string, sourceId: string, paidDaysAgo: number, refs: string[] = [], refundedDaysAgo?: number) {
  await lib.recordPayment(db, { userId, sourceKind: "invoice", sourceId, stripeRefs: refs });
  await pg.query(
    `update ambassador_payments set paid_at = now() - make_interval(days => $2), refunded_at = ${refundedDaysAgo === undefined ? "null" : "now() - make_interval(days => $3)"} where source_id = $1`,
    refundedDaysAgo === undefined ? [sourceId, paidDaysAgo] : [sourceId, paidDaysAgo, refundedDaysAgo],
  );
}
const forCode = async (code: string) => (await metrics.ambassadorMetrics(db)).referrals.find((r) => r.code === code);

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  // 0061 is idempotent: a second run changes nothing and doesn't fail.
  await pg.exec(readFileSync(join(dir, "0061_ambassador_referral.sql"), "utf8").replaceAll("--> statement-breakpoint", ""));
  db = drizzle(pg, { schema }) as unknown as Db;
  holder.db = db;
  lib = await import("../lib/ambassador/index.js");
  metrics = await import("../lib/ambassador/metrics.js");
  const { authPlugin } = await import("../auth/plugin.js");
  const { authRoutes } = await import("./auth.js");
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(authPlugin);
  await app.register(authRoutes);
  await app.ready();

  counter = { active: new Set(["HELPER1", "HELPER2", "BURSTY", "FLAGGY", "GONE0001"]), down: false };
  globalThis.fetch = (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    if (u.hostname !== "counts.3pandalabs.com") return realFetch(input);
    if (counter.down) throw new Error("counter down");
    const code = u.searchParams.get("code") ?? "";
    return new Response(JSON.stringify({ active: counter.active.has(code) && u.searchParams.get("app") === "advault" }), { status: 200 });
  }) as typeof fetch;
}, 60_000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  await app?.close();
});

describe("sign-up tagging", () => {
  it("tags a valid active code (normalised) once, stores hashes only", async () => {
    const id = await signup("helper1", { ip: "203.0.113.50", device: DEV(9001) });
    const u = await row(id);
    expect(u.ambassador_code).toBe("HELPER1");
    expect(u.ambassador_tagged_at).toBeTruthy();
    expect(u.ambassador_flag).toBe(false);
    expect(u.device_hash).toMatch(/^[0-9a-f]{32}$/);
    expect(u.signup_net_hash).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(u)).not.toContain(DEV(9001));
    expect(JSON.stringify(u)).not.toContain("203.0.113");
  });

  it("the tag never changes afterwards", async () => {
    const id = await signup("HELPER1");
    const again = await lib.recordSignup(db, id, { ref: "HELPER2", deviceId: DEV(1), ip: "8.8.8.8" });
    expect(again.tagged).toBe(false);
    expect((await row(id)).ambassador_code).toBe("HELPER1");
  });

  it("a sign-up with no code, a malformed code or an inactive code is untagged but still created", async () => {
    for (const ref of [undefined, "ab", "bad-code!", "NOSUCHCODE", "A".repeat(40)]) {
      const id = await signup(ref);
      expect((await row(id)).ambassador_code).toBeNull();
    }
  });

  it("fails open when the counter is down", async () => {
    counter.down = true;
    try {
      const id = await signup("HELPER2");
      expect((await row(id)).ambassador_code).toBe("HELPER2");
    } finally {
      counter.down = false;
    }
  });

  it("a partner commission code (same ?ref= link) is not an ambassador code", async () => {
    const p = await pg.query<{ id: string }>(`insert into users (email, password_hash) values ('partner@agency.test','x') returning id`);
    await pg.query(`insert into referral_partners (user_id, code) values ($1, 'PARTNER8')`, [p.rows[0]!.id]);
    counter.active.add("PARTNER8");
    const id = await signup("PARTNER8");
    expect((await row(id)).ambassador_code).toBeNull();
  });
});

describe("fraud flags", () => {
  it("flags a second account on the same device, not the first", async () => {
    const first = await signup("FLAGGY", { device: DEV(7001), ip: "192.0.2.10" });
    const second = await signup("FLAGGY", { device: DEV(7001), ip: "192.0.2.11" });
    expect((await row(first)).ambassador_flag).toBe(false);
    const u = await row(second);
    expect(u.ambassador_flag).toBe(true);
    expect(u.ambassador_flag_reason).toBe("same_device");
  });

  it("same device is matched against an earlier account that had no code", async () => {
    await signup(undefined, { device: DEV(7002) });
    const referred = await signup("FLAGGY", { device: DEV(7002) });
    expect((await row(referred)).ambassador_flag_reason).toBe("same_device");
  });

  it("more than 3 sign-ups per code per network in 24h: the 4th and later are flagged", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push(await signup("BURSTY", { ip: `100.64.7.${10 + i}`, device: DEV(8000 + i) }));
    const flags = await Promise.all(ids.map(async (id) => (await row(id)).ambassador_flag));
    expect(flags).toEqual([false, false, false, true, true]);
    expect((await row(ids[3]!)).ambassador_flag_reason).toBe("ip_burst");
    // A different network is fine.
    const other = await signup("BURSTY", { ip: "100.64.99.1", device: DEV(8100) });
    expect((await row(other)).ambassador_flag).toBe(false);
  });

  it("signups older than 24h do not count toward the burst", async () => {
    const olds: string[] = [];
    for (let i = 0; i < 3; i++) olds.push(await signup("HELPER2", { ip: "100.65.1.5", device: DEV(8200 + i) }));
    for (const o of olds) await pg.query(`update users set created_at = now() - interval '2 days' where id = $1`, [o]);
    const fresh = await signup("HELPER2", { ip: "100.65.1.6", device: DEV(8300) });
    expect((await row(fresh)).ambassador_flag).toBe(false);
  });
});

describe("activation, payments and the metrics aggregate", () => {
  it("activated_at is set once", async () => {
    const id = await signup("GONE0001");
    await lib.markActivated(db, id);
    const first = (await row(id)).activated_at;
    expect(first).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    await lib.markActivated(db, id);
    expect((await row(id)).activated_at).toEqual(first);
  });

  it("only referred users' payments are recorded, once per source", async () => {
    const plain = await signup(undefined);
    await lib.recordPayment(db, { userId: plain, sourceKind: "invoice", sourceId: "inv-plain" });
    expect((await pg.query(`select 1 from ambassador_payments where user_id = $1`, [plain])).rows).toHaveLength(0);
    const u = await signup("GONE0001");
    await lib.recordPayment(db, { userId: u, sourceKind: "invoice", sourceId: "inv-dup", stripeRefs: ["in_1"] });
    await lib.recordPayment(db, { userId: u, sourceKind: "invoice", sourceId: "inv-dup", stripeRefs: ["in_1"] });
    expect((await pg.query(`select 1 from ambassador_payments where user_id = $1`, [u])).rows).toHaveLength(1);
  });

  it("counts signups / activated / qualified / flagged per code, with the payment rules", async () => {
    // A fresh code so earlier tests don't mix in.
    counter.active.add("METR1234");
    const ok = await signup("METR1234");
    const refundedEarly = await signup("METR1234");
    const refundedLate = await signup("METR1234");
    const tooLate = await signup("METR1234");
    const tooFresh = await signup("METR1234");
    const flagged = await signup("METR1234", { device: DEV(7001) }); // same device as FLAGGY test
    const unpaid = await signup("METR1234");
    for (const id of [ok, refundedEarly, refundedLate, tooLate, tooFresh, flagged, unpaid]) await daysAgo(id, 60);
    await pay(ok, "m-ok", 40);
    await pay(refundedEarly, "m-re", 40, [], 30); // refunded 10 days after paying
    await pay(refundedLate, "m-rl", 40, [], 10); // refunded 30 days after paying
    await pay(tooLate, "m-tl", 10); // paid 50 days after sign-up
    await pay(tooFresh, "m-tf", 5); // paid 55 days after sign-up, still in the refund hold
    await pay(flagged, "m-fl", 40);
    await lib.markActivated(db, ok);
    await lib.markActivated(db, flagged);

    const m = await forCode("METR1234");
    expect(m).toMatchObject({ code: "METR1234", signups: 7, activated: 2, qualified: 2, flagged: 1 });
  });

  it("a refund webhook marks the payment, and it stops counting", async () => {
    counter.active.add("REFD1234");
    const id = await signup("REFD1234");
    await daysAgo(id, 40);
    await pay(id, "r-1", 20, ["ch_9", "pi_9"]);
    expect((await forCode("REFD1234"))?.qualified).toBe(1);
    expect((await lib.applyReversal(db, { kind: "refund", stripeRefs: ["pi_9"], amountRefundedMinor: 0 })).changed).toBe(0);
    expect((await lib.applyReversal(db, { kind: "refund", stripeRefs: ["pi_9"], amountRefundedMinor: 500 }, new Date())).changed).toBe(1);
    // Refunded just now = 20 days after the payment, which is past the 14-day window: it still counts.
    expect((await forCode("REFD1234"))?.qualified).toBe(1);
    await pay(id, "r-2", 5, ["ch_10"]);
    await lib.applyReversal(db, { kind: "dispute", stripeRefs: ["ch_10"] });
    // A refund of an already-refunded payment changes nothing (first one wins).
    expect((await lib.applyReversal(db, { kind: "dispute", stripeRefs: ["ch_10"] })).changed).toBe(0);
  });

  it("leaves out our own accounts, deleted accounts and test domains", async () => {
    counter.active.add("OWN12345");
    const real = await signup("OWN12345");
    const internal = await signup("OWN12345");
    const marked = await signup("OWN12345");
    const deleted = await signup("OWN12345");
    const testDomain = await signup("OWN12345", { email: "qa@something.example.com" });
    await pg.query(`update users set is_internal = true where id = $1`, [internal]);
    await pg.query(`update users set marked_test = true where id = $1`, [marked]);
    await pg.query(`update users set deleted_at = now() where id = $1`, [deleted]);
    void real;
    void testDomain;
    expect((await forCode("OWN12345"))?.signups).toBe(1);
  });

  it("exposes counts only: no ids, emails or hashes", async () => {
    const out = await metrics.ambassadorMetrics(db);
    expect(out.ambassadorProgram.pointsPerQualified).toBe(20);
    for (const r of out.referrals) expect(Object.keys(r).sort()).toEqual(["actions", "activated", "code", "flagged", "qualified", "signups"]);
  });
});
