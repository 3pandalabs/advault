// Meta for customers PR 2 (migration 0060): platform tag on the ledger, Meta spend
// sync (log-only by default), cross-platform wallet enforcement (log-only by
// default), per-platform spend in /billing/summary. PGlite, Meta mocked.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

let pg: PGlite;
let app: FastifyInstance;
let customer: string;
let internalUser: string;
let plain: string;
let accountId: string;

async function newUser(email: string, internal = false, allowlisted = false): Promise<string> {
  const r = await pg.query<{ id: string }>(
    `insert into users (email, password_hash, role, is_internal, meta_ads_enabled) values ($1, 'x', 'advertiser', $2, $3) returning id`,
    [email, internal, allowlisted],
  );
  return r.rows[0]!.id;
}

async function metaCampaign(owner: string, opts: { status?: string; daily?: number; metaDaily?: number | null; metaId?: string } = {}) {
  const r = await pg.query<{ id: string }>(
    `insert into campaigns (user_id, name, business_name, business_category, target_zip_codes, daily_budget_cents,
       meta_daily_budget_cents, currency_code, landing_url, status, meta_campaign_id, meta_status)
     values ($1, 'c', 'Joe', 'Plumbing', '{10001}', $2, $3, 'USD', 'https://example.com', 'draft', $4, $5) returning id`,
    [owner, opts.daily ?? 1000, opts.metaDaily ?? null, opts.metaId ?? `m${Math.random()}`, opts.status ?? "live"],
  );
  return r.rows[0]!.id;
}

async function googleCampaign(owner: string, daily: number, status = "live") {
  const r = await pg.query<{ id: string }>(
    `insert into campaigns (user_id, name, business_name, business_category, target_zip_codes, daily_budget_cents,
       currency_code, landing_url, status, ad_account_id, google_campaign_resource_name)
     values ($1, 'g', 'Joe', 'Plumbing', '{10001}', $2, 'USD', 'https://example.com', $3, $4, 'customers/1/campaigns/1') returning id`,
    [owner, daily, status, accountId],
  );
  return r.rows[0]!.id;
}

async function setBalance(user: string, minor: number) {
  await pg.query(
    `insert into wallets (user_id, currency_code, balance_minor) values ($1, 'USD', $2)
     on conflict (user_id) do update set balance_minor = excluded.balance_minor`,
    [user, minor],
  );
}

const day = (date: string, spendMicros: number) => ({ date, impressions: 1, reach: 1, linkClicks: 1, spendMicros });

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  holder.db = drizzle(pg, { schema });
  customer = await newUser("shop@x.test", false, true);
  plain = await newUser("plain@x.test");
  internalUser = await newUser("own@x.test", true);
  const a = await pg.query<{ id: string }>(
    `insert into ad_accounts (user_id, provider, customer_id, currency_code, is_managed, billing_mode, billing_link_status,
       login_customer_id, manager_customer_id, status, provision_status)
     values ($1, 'google_ads', '1234567890', 'USD', true, 'platform', 'active', '999', '999', 'active', 'active') returning id`,
    [customer],
  );
  accountId = a.rows[0]!.id;
  const { billingRoutes } = await import("./billing.js");
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(billingRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
});

beforeEach(async () => {
  await pg.query(`delete from ledger_entries`);
  await pg.query(`delete from campaigns`);
  await pg.query(`delete from wallets`);
});

const ledger = async () =>
  (await pg.query<{ type: string; amount_minor: number; platform: string | null; external_ref: string }>(
    `select type, amount_minor, platform, external_ref from ledger_entries order by created_at, external_ref`,
  )).rows;

describe("migration 0060", () => {
  it("is idempotent and backfills Google history only", async () => {
    await setBalance(customer, 5_000);
    const w = (await pg.query<{ id: string }>(`select id from wallets where user_id = $1`, [customer])).rows[0]!.id;
    await pg.query(
      `insert into ledger_entries (wallet_id, type, amount_minor, currency_code, external_ref, platform) values
       ($1,'spend',-100,'USD','gads:abc:2026-12-01',null), ($1,'topup',5000,'USD','stripe:x',null)`,
      [w],
    );
    const sql = readFileSync(join(__dirname, "../../drizzle/0060_meta_platform_split.sql"), "utf8");
    await pg.exec(sql);
    await pg.exec(sql);
    const rows = await ledger();
    expect(rows.find((r) => r.external_ref === "gads:abc:2026-12-01")!.platform).toBe("google");
    expect(rows.find((r) => r.external_ref === "stripe:x")!.platform).toBeNull();
  });

  it("rejects an unknown platform", async () => {
    await setBalance(customer, 100);
    const w = (await pg.query<{ id: string }>(`select id from wallets where user_id = $1`, [customer])).rows[0]!.id;
    await expect(
      pg.query(`insert into ledger_entries (wallet_id, type, amount_minor, currency_code, platform) values ($1,'topup',5,'USD','tiktok')`, [w]),
    ).rejects.toThrow();
  });
});

describe("syncMetaSpend", () => {
  it("is LOG-ONLY by default: counts what it would debit, writes nothing", async () => {
    const { syncMetaSpend } = await import("../lib/metaAds/spendSync.js");
    await setBalance(customer, 10_000);
    await metaCampaign(customer);
    const r = await syncMetaSpend({ mode: "log-only", fetchDaily: async () => [day("2026-12-18", 4_500_000)] });
    expect(r).toMatchObject({ mode: "log-only", campaigns: 1, recorded: 0, wouldRecord: 1, netDebitMinor: 450 });
    expect(await ledger()).toHaveLength(0);
    expect((await pg.query<{ b: number }>(`select balance_minor b from wallets`)).rows[0]!.b).toBe(10_000);
  });

  it("on: writes platform='meta' rows, only the difference on re-runs, restatements credited back", async () => {
    const { syncMetaSpend } = await import("../lib/metaAds/spendSync.js");
    await setBalance(customer, 10_000);
    const id = await metaCampaign(customer);
    let micros = 3_000_000;
    const fetchDaily = async () => [day("2026-12-18", micros)];
    await syncMetaSpend({ mode: "on", fetchDaily });
    expect(await syncMetaSpend({ mode: "on", fetchDaily })).toMatchObject({ recorded: 0 });
    micros = 4_000_000;
    await syncMetaSpend({ mode: "on", fetchDaily });
    micros = 3_500_000;
    await syncMetaSpend({ mode: "on", fetchDaily });
    const rows = await ledger();
    expect(rows.map((r) => [r.type, r.amount_minor, r.platform])).toEqual([
      ["spend", -300, "meta"],
      ["spend", -100, "meta"],
      ["adjustment", 50, "meta"],
    ]);
    expect(rows[0]!.external_ref).toBe(`meta:${id}:2026-12-18`);
    expect((await pg.query<{ b: number }>(`select balance_minor b from wallets`)).rows[0]!.b).toBe(9_650);
  });

  it("never debits an internal owner's campaign", async () => {
    const { syncMetaSpend } = await import("../lib/metaAds/spendSync.js");
    await metaCampaign(internalUser);
    const r = await syncMetaSpend({ mode: "on", fetchDaily: async () => [day("2026-12-18", 9_000_000)] });
    expect(r.campaigns).toBe(0);
    expect(await ledger()).toHaveLength(0);
  });

  it("keeps Google refs and Meta refs apart for the same campaign-day", async () => {
    const { syncMetaSpend } = await import("../lib/metaAds/spendSync.js");
    const { applyEntry } = await import("../lib/wallet/index.js");
    await setBalance(customer, 10_000);
    const id = await metaCampaign(customer);
    await applyEntry({ userId: customer, currency: "USD", type: "spend", amountMinor: -200, campaignId: id, externalRef: `gads:${id}:2026-12-18`, platform: "google", allowOverdraft: true });
    await syncMetaSpend({ mode: "on", fetchDaily: async () => [day("2026-12-18", 1_000_000)] });
    const rows = await ledger();
    expect(rows.map((r) => [r.platform, r.amount_minor]).sort()).toEqual([["google", -200], ["meta", -100]]);
  });
});

describe("enforceWallet (cross-platform)", () => {
  it("counts BOTH platforms' live daily budgets in one decision (pure)", async () => {
    const { combinedPausePlan } = await import("../lib/wallet/enforce.js");
    const live = [
      { campaignId: "g1", platform: "google" as const, dailyMinor: 1000, scheduled: true, launchedAt: new Date(1) },
      { campaignId: "m1", platform: "meta" as const, dailyMinor: 1000, scheduled: true, launchedAt: new Date(2) },
    ];
    // 2x headroom over BOTH ($40) is needed: $25 covers Google alone ($20) but not the sum.
    expect(combinedPausePlan({ balanceMinor: 2_500, live })).toHaveLength(1);
    expect(combinedPausePlan({ balanceMinor: 4_000, live })).toHaveLength(0);
    expect(combinedPausePlan({ balanceMinor: 0, live })).toHaveLength(2);
  });

  it("log-only: reports what it would pause and calls nothing", async () => {
    const { enforceWallet } = await import("../lib/wallet/enforce.js");
    await setBalance(customer, 0);
    await googleCampaign(customer, 500);
    await metaCampaign(customer, { daily: 700, metaDaily: 900 });
    const pause = vi.fn(async () => undefined);
    const r = await enforceWallet({ userId: customer, mode: "log-only", pause });
    expect(r.wouldPause.map((c) => c.platform).sort()).toEqual(["google", "meta"]);
    expect(r.wouldPause.find((c) => c.platform === "meta")!.dailyMinor).toBe(900);
    expect(pause).not.toHaveBeenCalled();
    expect(r.paused).toHaveLength(0);
  });

  it("on: pauses each platform's entry, a failure is reported and does not stop the rest", async () => {
    const { enforceWallet } = await import("../lib/wallet/enforce.js");
    await setBalance(customer, 0);
    await googleCampaign(customer, 500);
    await metaCampaign(customer);
    const pause = vi.fn(async (e: { platform: string }) => {
      if (e.platform === "google") throw new Error("boom");
    });
    const r = await enforceWallet({ userId: customer, mode: "on", pause });
    expect(pause).toHaveBeenCalledTimes(2);
    expect(r.paused.map((c) => c.platform)).toEqual(["meta"]);
    expect(r.failed.map((c) => c.platform)).toEqual(["google"]);
  });

  it("ignores an internal owner's Meta campaigns (no wallet)", async () => {
    const { liveWalletCampaigns } = await import("../lib/wallet/enforce.js");
    await metaCampaign(internalUser);
    expect(await liveWalletCampaigns(internalUser)).toHaveLength(0);
  });
});

describe("GET /billing/summary spend by platform", () => {
  it("splits ad spend into google and meta, total unchanged", async () => {
    const { applyEntry } = await import("../lib/wallet/index.js");
    await setBalance(customer, 10_000);
    await applyEntry({ userId: customer, currency: "USD", type: "spend", amountMinor: -700, externalRef: "gads:a:2026-12-18", platform: "google", allowOverdraft: true });
    await applyEntry({ userId: customer, currency: "USD", type: "spend", amountMinor: -300, externalRef: "meta:b:2026-12-18", platform: "meta", allowOverdraft: true });
    await applyEntry({ userId: customer, currency: "USD", type: "adjustment", amountMinor: 100, externalRef: "meta:b:2026-12-18:1", platform: "meta", allowOverdraft: true });
    const body = (await app.inject({ method: "GET", url: "/billing/summary", headers: { "x-test-user": customer } })).json();
    expect(body.passThrough.adSpendMinor).toBe(1000);
    expect(body.passThrough.byPlatform.google.adSpendMinor).toBe(700);
    expect(body.passThrough.byPlatform.meta.adSpendMinor).toBe(200);
  });
});

describe("customers NOT on the Meta allowlist are untouched", () => {
  it("sync, enforcement and responses are identical before and after", async () => {
    const { syncMetaSpend } = await import("../lib/metaAds/spendSync.js");
    const { enforceWallet, usersWithLiveMeta, liveWalletCampaigns } = await import("../lib/wallet/enforce.js");
    const { applyEntry } = await import("../lib/wallet/index.js");
    await setBalance(plain, 3_000);
    const plainAccount = (await pg.query<{ id: string }>(
      `insert into ad_accounts (user_id, provider, customer_id, currency_code, is_managed, billing_mode, billing_link_status,
         login_customer_id, manager_customer_id, status, provision_status)
       values ($1, 'google_ads', '5550001111', 'USD', true, 'platform', 'active', '999', '999', 'active', 'active') returning id`,
      [plain],
    )).rows[0]!.id;
    await applyEntry({ userId: plain, currency: "USD", type: "spend", amountMinor: -400, externalRef: "gads:z:2026-12-17", platform: "google", allowOverdraft: true });
    // Even a stray Meta campaign on a non-allowlisted account must not be read or debited.
    await metaCampaign(plain);
    const gId = await pg.query<{ id: string }>(
      `insert into campaigns (user_id, name, business_name, business_category, target_zip_codes, daily_budget_cents,
         currency_code, landing_url, status, ad_account_id, google_campaign_resource_name)
       values ($1, 'g', 'Joe', 'Plumbing', '{10001}', 800, 'USD', 'https://example.com', 'live',
         $2, 'customers/1/campaigns/2') returning id`,
      [plain, plainAccount],
    );
    expect(gId.rows).toHaveLength(1);

    const snap = async () => ({
      ledger: (await pg.query(`select w.user_id, l.type, l.amount_minor, l.platform, l.external_ref from ledger_entries l join wallets w on w.id = l.wallet_id where w.user_id = $1 order by l.external_ref`, [plain])).rows,
      wallet: (await pg.query(`select balance_minor from wallets where user_id = $1`, [plain])).rows,
    });
    const headers = { "x-test-user": plain };
    const before = { ...(await snap()), summary: (await app.inject({ method: "GET", url: "/billing/summary", headers })).json() };

    const fetchDaily = vi.fn(async () => [day("2026-12-18", 9_000_000)]);
    const logs: string[] = [];
    const r = await syncMetaSpend({ mode: "on", fetchDaily, log: (m) => logs.push(m) });
    expect(fetchDaily).not.toHaveBeenCalledWith(expect.stringMatching(/./), expect.anything());
    expect(r.campaigns).toBe(0);
    expect(await usersWithLiveMeta()).not.toContain(plain);
    expect((await liveWalletCampaigns(plain)).every((c) => c.platform === "google")).toBe(true);
    expect(logs).toHaveLength(0);

    const after = { ...(await snap()), summary: (await app.inject({ method: "GET", url: "/billing/summary", headers })).json() };
    expect(after).toEqual(before);
    expect(after.ledger.every((l: { platform: string }) => l.platform === "google")).toBe(true);
    expect(after.summary.passThrough.byPlatform.meta.adSpendMinor).toBe(0);
    expect(after.summary.passThrough.byPlatform.google.adSpendMinor).toBe(after.summary.passThrough.adSpendMinor);
    void enforceWallet;
  });

  it("META_ADS_MODE off: the hourly job does nothing at all", async () => {
    const { runMetaSpendSync } = await import("../render/metaSpendSync.js");
    const prev = process.env.META_ADS_MODE;
    process.env.META_ADS_MODE = "off";
    try {
      expect(await runMetaSpendSync()).toBeNull();
      process.env.META_ADS_MODE = "internal";
      expect(await runMetaSpendSync()).toBeNull();
    } finally {
      if (prev === undefined) delete process.env.META_ADS_MODE;
      else process.env.META_ADS_MODE = prev;
    }
  });
});
