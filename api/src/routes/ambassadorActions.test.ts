// Ambassador "actions" (migration 0062): distinct tagged users per code who did
// first_ad_launched / first_video_approved / renewed_second_month, flagged
// users excluded, totals only, set-once stamps. PGlite, no HTTP.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import type { Db } from "../lib/sharedAccount/index.js";
import { isRenewalInvoice } from "../lib/referrals/stripeEvent.js";

vi.hoisted(() => {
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
});

let pg: PGlite;
let db: Db;
let lib: typeof import("../lib/ambassador/index.js");
let metrics: typeof import("../lib/ambassador/metrics.js");
let seq = 0;

async function tagged(code: string, o: { flag?: boolean } = {}) {
  const email = `owner${++seq}@bakery-${seq}.test`;
  const r = await pg.query<{ id: string }>(
    `insert into users (email, password_hash, ambassador_code, ambassador_tagged_at, ambassador_flag)
     values ($1, 'x', $2, now(), $3) returning id`,
    [email, code, o.flag ?? false],
  );
  return r.rows[0]!.id;
}
const row = async (id: string) => (await pg.query<Record<string, unknown>>(`select * from users where id = $1`, [id])).rows[0]!;
const forCode = async (code: string) => (await metrics.ambassadorMetrics(db)).referrals.find((r) => r.code === code)!;

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  // 0062 is idempotent.
  await pg.exec(readFileSync(join(dir, "0062_ambassador_actions.sql"), "utf8").replaceAll("--> statement-breakpoint", ""));
  db = drizzle(pg, { schema }) as unknown as Db;
  lib = await import("../lib/ambassador/index.js");
  metrics = await import("../lib/ambassador/metrics.js");
}, 60_000);

describe("ambassador actions", () => {
  it("counts distinct users once, however many times they act", async () => {
    const a = await tagged("ACT0001");
    const b = await tagged("ACT0001");
    await tagged("ACT0001");
    await lib.markActivated(db, a);
    await lib.markActivated(db, a);
    await lib.markVideoApproved(db, a);
    await lib.markVideoApproved(db, a);
    await lib.markVideoApproved(db, b);
    await lib.recordPayment(db, { userId: a, sourceKind: "invoice", sourceId: "in_1", renewal: true });
    await lib.recordPayment(db, { userId: a, sourceKind: "invoice", sourceId: "in_2", renewal: true });
    const r = await forCode("ACT0001");
    expect(r.signups).toBe(3);
    expect(r.actions).toEqual({ first_ad_launched: 1, first_video_approved: 2, renewed_second_month: 1 });
  });

  it("excludes flagged users from every action but keeps `flagged` and `qualified` rules", async () => {
    const ok = await tagged("ACT0002");
    const bad = await tagged("ACT0002", { flag: true });
    for (const id of [ok, bad]) {
      await lib.markActivated(db, id);
      await lib.markVideoApproved(db, id);
      await lib.recordPayment(db, { userId: id, sourceKind: "invoice", sourceId: `in_${id}`, renewal: true });
    }
    const r = await forCode("ACT0002");
    expect(r.flagged).toBe(1);
    expect(r.actions).toEqual({ first_ad_launched: 1, first_video_approved: 1, renewed_second_month: 1 });
  });

  it("set-once: a second approval or renewal never moves the stamp", async () => {
    const id = await tagged("ACT0003");
    await lib.markVideoApproved(db, id);
    const first = (await row(id)).first_video_approved_at;
    expect(first).toBeTruthy();
    await pg.query(`update users set first_video_approved_at = now() - interval '5 days' where id = $1`, [id]);
    const stamped = (await row(id)).first_video_approved_at;
    await lib.markVideoApproved(db, id);
    expect((await row(id)).first_video_approved_at).toEqual(stamped);

    await lib.recordPayment(db, { userId: id, sourceKind: "invoice", sourceId: "in_a", renewal: true });
    await pg.query(`update users set second_payment_at = now() - interval '3 days' where id = $1`, [id]);
    const sp = (await row(id)).second_payment_at;
    await lib.recordPayment(db, { userId: id, sourceKind: "invoice", sourceId: "in_b", renewal: true });
    await lib.recordPayment(db, { userId: id, sourceKind: "invoice", sourceId: "in_a", renewal: true });
    expect((await row(id)).second_payment_at).toEqual(sp);
  });

  it("a first (non-renewal) invoice or fee never sets second_payment_at; untagged users never get a stamp", async () => {
    const id = await tagged("ACT0004");
    await lib.recordPayment(db, { userId: id, sourceKind: "invoice", sourceId: "in_first" });
    await lib.recordPayment(db, { userId: id, sourceKind: "creation_fee", sourceId: "fee_1" });
    expect((await row(id)).second_payment_at).toBeNull();
    expect((await forCode("ACT0004")).actions.renewed_second_month).toBe(0);

    const u = (await pg.query<{ id: string }>(`insert into users (email, password_hash) values ('plain@shop.test','x') returning id`)).rows[0]!.id;
    await lib.recordPayment(db, { userId: u, sourceKind: "invoice", sourceId: "in_plain", renewal: true });
    expect((await row(u)).second_payment_at).toBeNull();
  });

  it("a refunded or disputed renewal stops counting (counts may go down)", async () => {
    const id = await tagged("ACT0005");
    await lib.recordPayment(db, { userId: id, sourceKind: "invoice", sourceId: "in_r", stripeRefs: ["ch_r1"], renewal: true });
    expect((await forCode("ACT0005")).actions.renewed_second_month).toBe(1);
    await lib.applyReversal(db, { stripeRefs: ["ch_r1"], amountRefundedMinor: 500, kind: "refund" });
    expect((await forCode("ACT0005")).actions.renewed_second_month).toBe(0);
  });

  it("isRenewalInvoice only accepts subscription_cycle", () => {
    const ev = (reason: string) => ({ data: { object: { billing_reason: reason } } });
    expect(isRenewalInvoice(ev("subscription_cycle"))).toBe(true);
    expect(isRenewalInvoice(ev("subscription_create"))).toBe(false);
    expect(isRenewalInvoice(null)).toBe(false);
  });

  it("exposes totals only: no PII keys, program lists the action ids and points", async () => {
    const out = await metrics.ambassadorMetrics(db);
    const json = JSON.stringify(out);
    expect(json).not.toMatch(/email|user_?id|name|phone|amount|@/i);
    for (const r of out.referrals) {
      expect(Object.keys(r).sort()).toEqual(["actions", "activated", "code", "flagged", "qualified", "signups"]);
      expect(Object.keys(r.actions).sort()).toEqual(["first_ad_launched", "first_video_approved", "renewed_second_month"]);
      for (const n of Object.values(r.actions)) expect(Number.isInteger(n)).toBe(true);
    }
    expect(out.ambassadorProgram).toEqual({
      pointsPerQualified: 20,
      actions: ["first_ad_launched", "first_video_approved", "renewed_second_month"],
      actionPoints: { first_ad_launched: 5, first_video_approved: 3, renewed_second_month: 10 },
    });
  });
});
