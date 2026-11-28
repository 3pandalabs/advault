// Budget pause / resume (2026-11-28), on PGlite. Three scheduled $5/day ads
// sharing a $33.09 wallet: the hourly spend sync debited one ad $3.80
// (-> $29.29, under the 2x headroom line of $30) and then paused TWO ads, and
// the banner said "your ad budget ran out" with $29.29 left. These tests pin:
//   - the sync pauses only as many ads as it takes (one), whatever the order;
//   - the resume sweep uses the same rule, so the next sync neither restarts
//     nor re-pauses anything (no flap);
//   - the owner's Resume refuses what the next sync would pause, says what to
//     do, and once it succeeds no "paused for funds" banner is left;
//   - the owner pausing a funds-paused ad drops the funds marker.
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
  return {
    db: null as unknown,
    spend: [] as { campaignResourceName: string; date: string; costMicros: number }[],
    pauses: [] as string[],
    enables: [] as string[],
  };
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

vi.mock("../lib/googleAds/mcc.js", async (orig) => ({
  ...(await orig<typeof import("../lib/googleAds/mcc.js")>()),
  isMccConfigured: () => true,
  mccAccessToken: async () => "token",
  fetchCampaignSpend: async () => holder.spend,
  pauseCampaign: async (a: { campaignResourceName: string }) => {
    holder.pauses.push(a.campaignResourceName);
  },
  enableCampaign: async (a: { campaignResourceName: string }) => {
    holder.enables.push(a.campaignResourceName);
  },
}));
vi.mock("../lib/billing/managedCard.js", async (orig) => ({
  ...(await orig<object>()),
  syncCardLimit: async () => undefined,
  freezeCardsForUser: async () => undefined,
  unfreezeCardsForUser: async () => undefined,
}));
vi.mock("../lib/planBilling/index.js", async (orig) => ({
  ...(await orig<object>()),
  syncPlanBillingForUser: async () => undefined,
  planAllowsRunningFor: async () => true,
  ensurePlanForRunning: async () => ({ ok: true }),
}));
vi.mock("../lib/ops/notify.js", () => ({ notifyOps: async () => undefined }));
vi.mock("../lib/customerEmails/index.js", async (orig) => ({
  ...(await orig<object>()),
  notifyLowBudget: () => undefined,
}));

let app: FastifyInstance;
let pg: PGlite;
let userId: string;
let accountId: string;
const today = new Date().toISOString().slice(0, 10);
const SCHEDULE = JSON.stringify({ days: ["fri", "sat"], startHour: 0, endHour: 24 });

async function ad(name: string, launchedDaysAgo: number, opts: { status?: string; pausedForFunds?: boolean } = {}) {
  const r = await pg.query<{ id: string }>(
    `insert into campaigns (user_id, name, business_name, business_category, target_zip_codes, daily_budget_cents,
       currency_code, landing_url, status, ad_account_id, google_campaign_resource_name, ad_schedule, launched_at,
       paused_for_funds_at)
     values ($1, $2, $2, 'Plumbing', '{10001}', 500, 'USD', 'https://example.com', $3, $4,
       $5, $6::jsonb, now() - ($7 || ' days')::interval, $8) returning id`,
    [
      userId,
      name,
      opts.status ?? "live",
      accountId,
      `customers/1234567890/campaigns/${name}`,
      SCHEDULE,
      String(launchedDaysAgo),
      opts.pausedForFunds ? new Date() : null,
    ],
  );
  return r.rows[0]!.id;
}

async function setBalance(minor: number) {
  await pg.query(
    `insert into wallets (user_id, currency_code, balance_minor) values ($1, 'USD', $2)
     on conflict (user_id) do update set balance_minor = excluded.balance_minor`,
    [userId, minor],
  );
}

const state = async () =>
  (
    await pg.query<{ name: string; status: string; funds: boolean }>(
      `select name, status, paused_for_funds_at is not null as funds from campaigns order by name`,
    )
  ).rows;
const balance = async () =>
  (await pg.query<{ b: number }>(`select balance_minor as b from wallets where user_id = $1`, [userId])).rows[0]!.b;
const getWallet = async () =>
  (await app.inject({ method: "GET", url: "/wallet", headers: { "x-test-user": userId } })).json();
const post = (url: string) => app.inject({ method: "POST", url, headers: { "x-test-user": userId } });

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  holder.db = drizzle(pg, { schema });
  const u = await pg.query<{ id: string }>(
    `insert into users (email, password_hash, role) values ('shop@x.test', 'x', 'advertiser') returning id`,
  );
  userId = u.rows[0]!.id;
  const a = await pg.query<{ id: string }>(
    `insert into ad_accounts (user_id, provider, customer_id, currency_code, is_managed, billing_mode, billing_link_status,
       login_customer_id, manager_customer_id, status, provision_status)
     values ($1, 'google_ads', '1234567890', 'USD', true, 'platform', 'active', '999', '999', 'active', 'active') returning id`,
    [userId],
  );
  accountId = a.rows[0]!.id;

  const { billingRoutes } = await import("./billing.js");
  const { campaignRunStateRoutes } = await import("./campaignRunState.js");
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  await app.register(billingRoutes);
  await app.register(campaignRunStateRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
});

beforeEach(async () => {
  await pg.query(`delete from ledger_entries`);
  await pg.query(`delete from campaigns`);
  holder.spend = [];
  holder.pauses = [];
  holder.enables = [];
});

describe("spend sync: pause only what it takes (today's scenario)", () => {
  it("three $5 ads, $33.09, $3.80 spent -> $29.29: ONE paused, two stay live, and the next sync changes nothing", async () => {
    const { runSpendSync } = await import("../render/spendSync.js");
    await setBalance(3_309);
    await ad("restaurant", 8);
    await ad("plumber", 7);
    await ad("realestate", 6);
    holder.spend = [{ campaignResourceName: "customers/1234567890/campaigns/restaurant", date: today, costMicros: 3_800_000 }];

    const first = await runSpendSync();
    expect(await balance()).toBe(2_929);
    expect(first.paused).toBe(1);
    expect(await state()).toEqual([
      { name: "plumber", status: "live", funds: false },
      { name: "realestate", status: "paused", funds: true }, // newest launch
      { name: "restaurant", status: "live", funds: false },
    ]);

    // No flap: the resume sweep counts the two live ads (2 x $10 + 3 x $5 =
    // $35 > $29.29) and the pause rule is satisfied ($29.29 >= 2 x $10).
    const second = await runSpendSync();
    expect(second).toMatchObject({ paused: 0, resumed: 0 });
    expect(holder.enables).toEqual([]);
    expect((await state()).filter((c) => c.status === "paused")).toHaveLength(1);

    // The banner: paused to protect the budget, NOT "ran out".
    const w = await getWallet();
    expect(w.budget.state).toBe("protecting");
    expect(w.budget.pausedForFunds).toHaveLength(1);
  });

  it("pauses everything at $0", async () => {
    const { runSpendSync } = await import("../render/spendSync.js");
    await setBalance(300);
    await ad("a", 3);
    await ad("b", 2);
    holder.spend = [{ campaignResourceName: "customers/1234567890/campaigns/a", date: today, costMicros: 3_000_000 }];
    expect((await runSpendSync()).paused).toBe(2);
    expect((await getWallet()).budget.state).toBe("empty");
  });
});

describe("resume sweep uses the same rule as the pause", () => {
  it("restarts an ad only when the already-live ads are covered too", async () => {
    const { resumeFundedCampaigns } = await import("../lib/billing/resume.js");
    await ad("a", 3);
    await ad("b", 2);
    await ad("c", 1, { status: "paused", pausedForFunds: true });
    await setBalance(3_499); // 2 x $10 + 3 x $5 = $35
    expect(await resumeFundedCampaigns(userId)).toBe(0);
    await setBalance(3_500);
    expect(await resumeFundedCampaigns(userId)).toBe(1);
    expect((await state()).every((c) => c.status === "live" && !c.funds)).toBe(true);
  });
});

describe("the owner's Resume button", () => {
  it("refuses what the next sync would pause again, and says how much to add or to pause another ad", async () => {
    await ad("restaurant", 8);
    await ad("plumber", 7);
    const id = await ad("realestate", 6, { status: "paused", pausedForFunds: true });
    await setBalance(2_929);
    const res = await post(`/campaigns/${id}/resume`);
    expect(res.statusCode).toBe(402);
    expect(res.json()).toMatchObject({
      error: "insufficient_funds",
      balanceMinor: 2_929,
      requiredMinor: 3_500,
      shortfallMinor: 571,
      otherLiveCount: 2,
    });
    expect(res.json().detail).toContain("$29.29 isn't enough to safely run 3 ads");
    expect(res.json().detail).toContain("Add at least $5.71");
    expect(res.json().detail).toContain("pause another ad");
    expect(holder.enables).toEqual([]);
  });

  it("after pausing another ad, the resume goes through, clears the funds marker and the banner", async () => {
    const restaurant = await ad("restaurant", 8);
    const plumber = await ad("plumber", 7, { status: "paused", pausedForFunds: true });
    const realestate = await ad("realestate", 6);
    await setBalance(2_929);
    expect((await getWallet()).budget.state).toBe("protecting");

    expect((await post(`/campaigns/${realestate}/pause`)).statusCode).toBe(200);
    const res = await post(`/campaigns/${plumber}/resume`);
    expect(res.statusCode).toBe(200);
    expect(holder.enables).toEqual(["customers/1234567890/campaigns/plumber"]);
    expect(await state()).toEqual([
      { name: "plumber", status: "live", funds: false },
      { name: "realestate", status: "paused", funds: false },
      { name: "restaurant", status: "live", funds: false },
    ]);
    const w = await getWallet();
    expect(w.budget).toMatchObject({ state: "ok", pausedForFunds: [] });
    expect([...w.budget.liveCampaignIds].sort()).toEqual([restaurant, plumber].sort());

    // And the next sync leaves it alone.
    const { runSpendSync } = await import("../render/spendSync.js");
    expect(await runSpendSync()).toMatchObject({ paused: 0, resumed: 0 });
  });

  it("with nothing else live it is the old 3-days-of-its-own-budget rule", async () => {
    const id = await ad("solo", 3, { status: "paused", pausedForFunds: true });
    await setBalance(1_499);
    const res = await post(`/campaigns/${id}/resume`);
    expect(res.statusCode).toBe(402);
    expect(res.json().detail).toContain("Add at least $0.01");
    await setBalance(1_500);
    expect((await post(`/campaigns/${id}/resume`)).statusCode).toBe(200);
  });
});

describe("owner pause of a funds-paused ad", () => {
  it("drops the funds marker: no banner, and a top-up won't switch it back on", async () => {
    const id = await ad("x", 3, { status: "paused", pausedForFunds: true });
    await setBalance(100);
    expect((await getWallet()).budget.state).toBe("protecting");
    const res = await post(`/campaigns/${id}/pause`);
    expect(res.statusCode).toBe(200);
    expect(res.json().alreadyPaused).toBe(true);
    expect(await state()).toEqual([{ name: "x", status: "paused", funds: false }]);
    expect((await getWallet()).budget.state).toBe("idle");
    await setBalance(10_000);
    const { resumeFundedCampaigns } = await import("../lib/billing/resume.js");
    expect(await resumeFundedCampaigns(userId)).toBe(0);
  });
});

describe("GET /wallet ignores a funds-paused ad whose run has ended", () => {
  it("no banner for an ad that can never restart", async () => {
    const id = await ad("ended", 20, { status: "paused", pausedForFunds: true });
    await pg.query(`update campaigns set ends_on = (current_date - 2) where id = $1`, [id]);
    await setBalance(100);
    expect((await getWallet()).budget).toMatchObject({ state: "idle", pausedForFunds: [] });
  });
});
