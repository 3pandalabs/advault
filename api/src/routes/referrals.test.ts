// Referral program end to end on PGlite (migration 0052, lib/referrals,
// routes/referrals.ts, the /webhooks/stripe refund path): attribution at
// sign-up on both apps (once, self-referral blocked), commission math on our
// revenue only, the 12-month cap, hold -> payable -> paid, refund and dispute
// reversal, idempotency per Stripe event, and the admin/internal guards.
import { createHmac } from "node:crypto";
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
    ADMIN_ANALYTICS_TOKEN: "analytics-token-for-tests",
    STRIPE_WEBHOOK_SECRET: "whsec_test_referrals",
    SITEVAULT_INTERNAL_TOKEN: "sitevault-internal-for-tests",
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
let lib: typeof import("../lib/referrals/index.js");
let sign: (sub: string, role?: "advertiser" | "admin") => string;

const ADMIN = "analytics-token-for-tests";
const INTERNAL = "sitevault-internal-for-tests";

async function newUser(email: string, extra = ""): Promise<string> {
  const r = await pg.query<{ id: string }>(`insert into users (email, password_hash${extra ? ", " + extra.split("=")[0] : ""}) values ($1, 'x'${extra ? ", " + extra.split("=")[1] : ""}) returning id`, [email]);
  return r.rows[0]!.id;
}
const userRow = async (id: string) =>
  (await pg.query<{ referred_by_user_id: string | null; referred_at: Date | null }>(`select referred_by_user_id, referred_at from users where id = $1`, [id])).rows[0]!;
const commissions = async (customer: string) =>
  (
    await pg.query<{ id: string; status: string; amount_minor: number; revenue_minor: number; gross_minor: number }>(
      `select id, status, amount_minor, revenue_minor, gross_minor from referral_commissions where customer_user_id = $1 order by customer_paid_at`,
      [customer],
    )
  ).rows;

function stripeHeader(body: string, secret = "whsec_test_referrals") {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
}

beforeAll(async () => {
  pg = new PGlite();
  const dir = join(__dirname, "../../drizzle");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  // 0052 is idempotent: a second run changes nothing and doesn't fail.
  await pg.exec(readFileSync(join(dir, "0052_referrals.sql"), "utf8").replaceAll("--> statement-breakpoint", ""));
  db = drizzle(pg, { schema }) as unknown as Db;
  holder.db = db;
  lib = await import("../lib/referrals/index.js");
  const { signAccessToken } = await import("../auth/jwt.js");
  sign = (sub, role = "advertiser") => signAccessToken({ sub, role });

  const { authPlugin } = await import("../auth/plugin.js");
  const { authRoutes } = await import("./auth.js");
  const { sitevaultAuthRoutes } = await import("./sitevaultAuth.js");
  const { referralRoutes, sitevaultReferralRoutes } = await import("./referrals.js");
  const { stripeWebhookRoutes } = await import("./stripeWebhook.js");
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    (req as { rawBody?: string }).rawBody = String(body);
    try {
      done(null, body ? JSON.parse(String(body)) : {});
    } catch (e) {
      done(e as Error, undefined);
    }
  });
  await app.register(authPlugin);
  await app.register(authRoutes);
  await app.register(sitevaultAuthRoutes, { db });
  await app.register(sitevaultReferralRoutes, { db });
  await app.register(referralRoutes, { db });
  await app.register(stripeWebhookRoutes);
  await app.ready();
}, 60_000);

afterAll(async () => {
  await app?.close();
});

describe("attribution", () => {
  it("a partner gets a code and links for both apps", async () => {
    const p = await newUser("agency@studio-one.test");
    const res = await app.inject({ method: "GET", url: "/referrals/me", headers: { authorization: `Bearer ${sign(p)}` } });
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b.code).toMatch(/^[A-Z0-9]{8}$/);
    expect(b.links.advault).toBe(`https://advault.3pandalabs.com/?ref=${b.code}`);
    expect(b.links.sitevault).toBe(`https://sitevault.3pandalabs.com/?ref=${b.code}`);
    expect(b.program).toMatchObject({ ratePercent: 20, months: 12, holdDays: 30, cookieDays: 60 });
    // Same code every time.
    const again = await app.inject({ method: "GET", url: "/referrals/me", headers: { authorization: `Bearer ${sign(p)}` } });
    expect(again.json().code).toBe(b.code);
    expect((await app.inject({ method: "GET", url: "/referrals/me" })).statusCode).toBe(401);
  });

  it("an AdVault sign-up with the cookie's code is credited once and never changed", async () => {
    const p1 = await newUser("one@partner-a.test");
    const p2 = await newUser("two@partner-b.test");
    const c1 = (await lib.ensurePartner(db, p1)).code;
    const c2 = (await lib.ensurePartner(db, p2)).code;
    const res = await app.inject({
      method: "POST",
      url: "/auth/register",
      payload: { email: "shop@bakery.test", password: "long-enough-password", referralCode: c1.toLowerCase() },
    });
    expect(res.statusCode).toBe(201);
    const [{ id }] = (await pg.query<{ id: string }>(`select id from users where email = 'shop@bakery.test'`)).rows;
    const row = await userRow(id!);
    expect(row.referred_by_user_id).toBe(p1);
    expect(row.referred_at).not.toBeNull();
    // A later code never replaces it, in code or at the database.
    expect(await lib.attributeSignup(db, id!, c2)).toBe("already_referred");
    await expect(pg.query(`update users set referred_by_user_id = $1 where id = $2`, [p2, id])).rejects.toThrow(/write-once/);
    expect((await userRow(id!)).referred_by_user_id).toBe(p1);
  });

  it("a SiteVault sign-up is credited through the internal create", async () => {
    const p = await newUser("sv@partner-c.test");
    const code = (await lib.ensurePartner(db, p)).code;
    const res = await app.inject({
      method: "POST",
      url: "/internal/sitevault/accounts",
      headers: { authorization: `Bearer ${INTERNAL}` },
      payload: { email: "florist@flowers.test", password: "password123", referralCode: code },
    });
    expect(res.statusCode).toBe(201);
    expect((await userRow(res.json().userId)).referred_by_user_id).toBe(p);
  });

  it("blocks self-referral by account and by company domain, allows free mail", async () => {
    const p = await newUser("boss@acme-roofing.test");
    const code = (await lib.ensurePartner(db, p)).code;
    expect(await lib.attributeSignup(db, p, code)).toBe("same_user");
    const sameCo = await newUser("crew@ACME-roofing.test");
    expect(await lib.attributeSignup(db, sameCo, code)).toBe("same_domain");
    expect((await userRow(sameCo)).referred_by_user_id).toBeNull();

    const g = await newUser("freelancer@gmail.com");
    const gCode = (await lib.ensurePartner(db, g)).code;
    const friend = await newUser("friend@gmail.com");
    expect(await lib.attributeSignup(db, friend, gCode)).toBe("attributed");
    expect(await lib.attributeSignup(db, await newUser("x@y.test"), "NOPE2345")).toBe("unknown_code");
  });

  it("counts clicks only (no IP), and always answers 204", async () => {
    const p = await newUser("clicks@partner-d.test");
    const code = (await lib.ensurePartner(db, p)).code;
    for (const a of ["advault", "advault", "sitevault"]) {
      expect((await app.inject({ method: "POST", url: "/referrals/click", payload: { code, app: a } })).statusCode).toBe(204);
    }
    expect((await app.inject({ method: "POST", url: "/referrals/click", payload: { code: "UNKNOWN99" } })).statusCode).toBe(204);
    const r = await pg.query<{ app: string; clicks: number }>(`select app, clicks from referral_clicks where partner_user_id = $1 order by app`, [p]);
    expect(r.rows).toEqual([
      { app: "advault", clicks: 2 },
      { app: "sitevault", clicks: 1 },
    ]);
    const cols = await pg.query<{ column_name: string }>(`select column_name from information_schema.columns where table_name = 'referral_clicks'`);
    expect(cols.rows.map((c) => c.column_name).sort()).toEqual(["app", "clicks", "day", "partner_user_id"]);
  });
});

describe("commissions", () => {
  let partner: string;
  let customer: string;
  beforeAll(async () => {
    partner = await newUser("earner@partner-e.test");
    const code = (await lib.ensurePartner(db, partner)).code;
    customer = await newUser("dentist@smiles.test");
    await lib.attributeSignup(db, customer, code);
  });

  const pay = (over: Partial<Parameters<typeof lib.recordCommission>[1]>, now?: Date) =>
    lib.recordCommission(
      db,
      {
        customerUserId: customer,
        app: "advault",
        sourceKind: "purchase",
        sourceId: `src-${Math.random()}`,
        stripeEventId: `evt_${Math.random().toString(36).slice(2)}`,
        stripeRefs: [],
        currency: "USD",
        grossMinor: 1_000,
        revenueMinor: 1_000,
        ...over,
      },
      now,
    );

  it("is 20% of OUR revenue: a $55 month (plan $20 + budget $35) earns $4", async () => {
    const r = await pay(
      { sourceKind: "invoice", sourceId: "inv-1", stripeEventId: "evt_month1", stripeRefs: ["in_month1", "pi_month1"], grossMinor: 5_500, revenueMinor: 2_000, paidAt: new Date("2026-01-10T00:00:00Z") },
      new Date("2026-01-10T00:00:00Z"),
    );
    expect(r).toMatchObject({ status: "created", amountMinor: 400 });
    // A top-up (all budget) or a non-USD payment earns nothing.
    expect(await pay({ grossMinor: 5_000, revenueMinor: 0 })).toMatchObject({ status: "skipped", reason: "no_revenue" });
    expect(await pay({ currency: "INR" })).toMatchObject({ status: "skipped", reason: "currency" });
    expect(await pay({ testMode: true })).toMatchObject({ status: "skipped", reason: "test_mode" });
  });

  it("is idempotent per Stripe event and per source", async () => {
    expect(await pay({ sourceId: "inv-1b", stripeEventId: "evt_month1" })).toEqual({ status: "duplicate" });
    expect(await pay({ sourceKind: "invoice", sourceId: "inv-1", stripeEventId: "evt_other_copy" })).toEqual({ status: "duplicate" });
    expect((await commissions(customer)).length).toBe(1);
  });

  it("stops after 12 months from the first payment", async () => {
    const inside = await pay({ paidAt: new Date("2026-12-31T00:00:00Z") }, new Date("2027-06-01T00:00:00Z"));
    expect(inside.status).toBe("created");
    const after = await pay({ paidAt: new Date("2027-01-10T00:00:00Z") }, new Date("2027-06-01T00:00:00Z"));
    expect(after).toMatchObject({ status: "skipped", reason: "window_over" });
  });

  it("skips customers nobody referred, internal accounts and admins", async () => {
    const lone = await newUser("lone@nobody.test");
    expect(await pay({ customerUserId: lone })).toMatchObject({ status: "skipped", reason: "not_referred" });
    const code = (await lib.ensurePartner(db, partner)).code;
    const internal = await newUser("ops@ours.test", "is_internal=true");
    await lib.attributeSignup(db, internal, code);
    expect(await pay({ customerUserId: internal })).toMatchObject({ status: "skipped", reason: "not_a_customer" });
  });

  it("a refund inside the hold takes the ad budget first, then reverses; after the hold nothing changes", async () => {
    const c = await newUser("cafe@coffee.test");
    await lib.attributeSignup(db, c, (await lib.ensurePartner(db, partner)).code);
    const paid = new Date("2026-03-01T00:00:00Z");
    await lib.recordCommission(
      db,
      { customerUserId: c, app: "advault", sourceKind: "invoice", sourceId: "inv-cafe", stripeEventId: "evt_cafe", stripeRefs: ["in_cafe", "pi_cafe"], currency: "USD", grossMinor: 5_500, revenueMinor: 2_000, paidAt: paid },
      paid,
    );
    const during = new Date("2026-03-10T00:00:00Z");
    // $35 of unused budget back: commission unchanged.
    await lib.applyStripeReversal(db, { kind: "refund", stripeRefs: ["ch_x", "pi_cafe"], amountRefundedMinor: 3_500 }, during);
    expect((await commissions(c))[0]).toMatchObject({ status: "pending", amount_minor: 400 });
    // $10 more: half our revenue gone.
    await lib.applyStripeReversal(db, { kind: "refund", stripeRefs: ["pi_cafe"], amountRefundedMinor: 4_500 }, during);
    expect((await commissions(c))[0]).toMatchObject({ status: "pending", amount_minor: 200 });
    // Fully refunded: reversed.
    await lib.applyStripeReversal(db, { kind: "refund", stripeRefs: ["pi_cafe"], amountRefundedMinor: 5_500 }, during);
    expect((await commissions(c))[0]).toMatchObject({ status: "reversed", amount_minor: 0 });

    // A dispute after the hold changes nothing.
    const c2 = await newUser("gym@fit.test");
    await lib.attributeSignup(db, c2, (await lib.ensurePartner(db, partner)).code);
    await lib.recordCommission(
      db,
      { customerUserId: c2, app: "sitevault", sourceKind: "sitevault", sourceId: "in_gym", stripeEventId: "evt_gym", stripeRefs: ["pi_gym"], currency: "USD", grossMinor: 8_900, revenueMinor: 8_900, paidAt: paid },
      paid,
    );
    expect((await lib.applyStripeReversal(db, { kind: "dispute", stripeRefs: ["pi_gym"] }, new Date("2026-04-15T00:00:00Z"))).changed).toBe(0);
    expect((await commissions(c2))[0]).toMatchObject({ status: "pending", amount_minor: 1_780 });
  });

  it("a signed charge.dispute.created on /webhooks/stripe reverses inside the hold; unsigned is refused", async () => {
    const c = await newUser("salon@hair.test");
    await lib.attributeSignup(db, c, (await lib.ensurePartner(db, partner)).code);
    await lib.recordCommission(db, {
      customerUserId: c, app: "advault", sourceKind: "purchase", sourceId: "pur-salon", stripeEventId: "evt_salon",
      stripeRefs: ["cs_salon", "pi_salon"], currency: "USD", grossMinor: 1_000, revenueMinor: 1_000,
    });
    const body = JSON.stringify({ id: "evt_dp", type: "charge.dispute.created", data: { object: { id: "dp_1", charge: "ch_salon", payment_intent: "pi_salon" } } });
    const bad = await app.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", "stripe-signature": stripeHeader(body, "wrong") } });
    expect(bad.statusCode).toBe(400);
    expect((await commissions(c))[0]!.status).toBe("pending");
    const ok = await app.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", "stripe-signature": stripeHeader(body) } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().referralCommissionsChanged).toBe(1);
    expect((await commissions(c))[0]).toMatchObject({ status: "reversed", amount_minor: 0 });
  });

  it("SiteVault's forwarded payment needs the internal bearer and earns on the full amount", async () => {
    const c = await newUser("plumber@pipes.test");
    await lib.attributeSignup(db, c, (await lib.ensurePartner(db, partner)).code);
    const payload = { userId: c, stripeEventId: "evt_sv1", sourceId: "in_sv1", amountMinor: 4_900, currency: "usd", stripeRefs: ["in_sv1", "pi_sv1"] };
    expect((await app.inject({ method: "POST", url: "/internal/sitevault/referral-payments", payload })).statusCode).toBe(401);
    const res = await app.inject({ method: "POST", url: "/internal/sitevault/referral-payments", headers: { authorization: `Bearer ${INTERNAL}` }, payload });
    expect(res.statusCode).toBe(200);
    await app.inject({ method: "POST", url: "/internal/sitevault/referral-payments", headers: { authorization: `Bearer ${INTERNAL}` }, payload });
    expect(await commissions(c)).toEqual([expect.objectContaining({ status: "pending", amount_minor: 980, revenue_minor: 4_900 })]);
  });
});

describe("partner dashboard and admin payouts", () => {
  let partner: string;
  beforeAll(async () => {
    partner = await newUser("payee@partner-f.test");
    const code = (await lib.ensurePartner(db, partner)).code;
    // Two customers: $150 of revenue paid 2026-10-01 (payable 10-31) and $10 paid 2026-11-20 (pending until 12-20).
    for (const [email, rev, at, ev] of [
      ["a@one.test", 15_000, "2026-10-01T00:00:00Z", "evt_pa"],
      ["b@two.test", 1_000, "2026-11-20T00:00:00Z", "evt_pb"],
    ] as const) {
      const c = await newUser(email);
      await lib.attributeSignup(db, c, code);
      await lib.recordCommission(db, { customerUserId: c, app: "advault", sourceKind: "purchase", sourceId: ev, stripeEventId: ev, stripeRefs: [], currency: "USD", grossMinor: rev, revenueMinor: rev, paidAt: new Date(at) }, new Date(at));
    }
  });

  it("shows clicks, sign-ups, paying customers and pending / payable / paid", async () => {
    const s = await lib.partnerSummary(db, partner, new Date("2026-11-28T00:00:00Z"));
    expect(s).toMatchObject({ signups: 2, payingCustomers: 2, pendingMinor: 200, payableMinor: 3_000, paidMinor: 0 });
  });

  it("stores a PayPal/Wise email only, and refuses anything else", async () => {
    const auth = { authorization: `Bearer ${sign(partner)}` };
    expect((await app.inject({ method: "PUT", url: "/referrals/me/payout-email", headers: auth, payload: { payoutEmail: "021000021 1234" } })).statusCode).toBe(400);
    const ok = await app.inject({ method: "PUT", url: "/referrals/me/payout-email", headers: auth, payload: { payoutEmail: "Payee@PayPal.example" } });
    expect(ok.json()).toEqual({ payoutEmail: "payee@paypal.example" });
  });

  it("admin payouts need the token or an admin session", async () => {
    const url = "/admin/referrals/payouts?month=2026-11";
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url, headers: { authorization: "Bearer wrong" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${sign(partner)}` } })).statusCode).toBe(403);
    const admin = await newUser("boss@3pl.test", "role='admin'");
    expect((await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${sign(admin, "admin")}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/admin/referrals/mark-paid", payload: { partnerUserId: partner, month: "2026-11" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/admin/referrals/payouts?month=nope", headers: { authorization: `Bearer ${ADMIN}` } })).statusCode).toBe(400);
  });

  it("code-exists: guarded, validated, case-insensitive, boolean only", async () => {
    const url = (c: string) => `/admin/referrals/code-exists?code=${c}`;
    const auth = { authorization: `Bearer ${ADMIN}` };
    expect((await app.inject({ method: "GET", url: url("ABCD1234") })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: url("ABCD1234"), headers: { authorization: "Bearer wrong" } })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: url("ABCD1234"), headers: { authorization: `Bearer ${sign(partner)}` } })).statusCode).toBe(403);
    for (const bad of ["abc", "AB-CD12", "A".repeat(21)]) {
      const r = await app.inject({ method: "GET", url: url(bad), headers: auth });
      expect(r.statusCode).toBe(400);
      expect(r.json()).toEqual({ error: "invalid_code" });
    }
    expect((await app.inject({ method: "GET", url: "/admin/referrals/code-exists", headers: auth })).statusCode).toBe(400);
    const me = await app.inject({ method: "GET", url: "/referrals/me", headers: { authorization: `Bearer ${sign(partner)}` } });
    const code = (me.json() as { code: string }).code;
    for (const c of [code, code.toLowerCase()]) {
      const r = await app.inject({ method: "GET", url: url(c), headers: auth });
      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({ exists: true });
    }
    expect((await app.inject({ method: "GET", url: url("ZZZZ9999"), headers: auth })).json()).toEqual({ exists: false });
    // An ambassador code already tagged on a user (migration 0061) also counts as taken.
    await pg.query(`update users set ambassador_code = $1 where email = (select email from users limit 1)`, ["AMBA2026"]);
    expect((await app.inject({ method: "GET", url: url("amba2026"), headers: auth })).json()).toEqual({ exists: true });
  });

  it("lists payable per partner for the month, exports CSV, and marks paid once", async () => {
    const auth = { authorization: `Bearer ${ADMIN}` };
    // October: the October payment's hold ends 10-31, inside October.
    const oct = (await app.inject({ method: "GET", url: "/admin/referrals/payouts?month=2026-10", headers: auth })).json();
    const mine = oct.partners.find((p: { partnerUserId: string }) => p.partnerUserId === partner);
    expect(mine).toMatchObject({ commissions: 1, totalMinor: 3_000, meetsMinimum: true, needsW9: false, payoutEmail: "payee@paypal.example" });

    const csv = await app.inject({ method: "GET", url: "/admin/referrals/payouts.csv?month=2026-10", headers: auth });
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body.split("\n")[0]).toBe("month,partner_email,code,payout_email,commissions,amount_usd,meets_minimum,paid_this_year_usd,w9_needed,partner_user_id");
    expect(csv.body).toContain("payee@partner-f.test");
    expect(csv.body).toContain(",30.00,true,0.00,false,");

    const paid = await app.inject({ method: "POST", url: "/admin/referrals/mark-paid", headers: auth, payload: { partnerUserId: partner, month: "2026-10", payoutRef: "PayPal 123" } });
    expect(paid.json()).toEqual({ commissions: 1, totalMinor: 3_000 });
    const again = await app.inject({ method: "POST", url: "/admin/referrals/mark-paid", headers: auth, payload: { partnerUserId: partner, month: "2026-10" } });
    expect(again.json()).toEqual({ commissions: 0, totalMinor: 0 });
    const s = await lib.partnerSummary(db, partner);
    expect(s.paidMinor).toBe(3_000);
  });

  it("flags a W-9 once the year's payouts reach $600", async () => {
    const big = await newUser("big@agency-g.test");
    const code = (await lib.ensurePartner(db, big)).code;
    const c = await newUser("chain@stores.test");
    await lib.attributeSignup(db, c, code);
    const at = new Date("2026-06-01T00:00:00Z");
    await lib.recordCommission(db, { customerUserId: c, app: "advault", sourceKind: "purchase", sourceId: "big1", stripeEventId: "evt_big1", stripeRefs: [], currency: "USD", grossMinor: 300_000, revenueMinor: 300_000, paidAt: at }, at);
    const rows = await lib.payoutsForMonth(db, "2026-07");
    expect(rows!.find((r) => r.partnerUserId === big)).toMatchObject({ totalMinor: 60_000, needsW9: true });
  });
});
