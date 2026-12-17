import crypto from "node:crypto";
import { and, count, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { hashSecret } from "../auth/password.js";
import { requireAuth } from "../auth/plugin.js";
import { db } from "../db/index.js";
import { campaigns, users } from "../db/schema.js";
import { INDIA_MAX_DAILY_BUDGET_PAISE, indiaMinDailyBudgetInr, indiaPilotMode } from "../lib/india/env.js";
import { indiaCallerAllowed, regionOf } from "../lib/india/policy.js";
import { normalizePhone } from "../lib/phone/index.js";
import { testCustomerOwner } from "./testCustomers.js";

// India pilot, step 1: ADMIN-ONLY preview (INDIA_PILOT_MODE=off|admin, lib/india).
//
//   GET  /india-pilot/status                          signed in: { enabled, region }
//   GET  /admin/india-pilot                           admin: flag state, limits, test customers
//   POST /admin/india-pilot/test-customers            admin: new IN-region test customer
//   POST /admin/india-pilot/test-customers/:id/region admin: switch an owned test customer's region
//
// Gate order mirrors metaAds: signed in -> role read from the DATABASE at
// request time -> mode. With the mode off, /status says enabled:false and the
// /admin routes answer 404 (nothing to find); a non-admin gets enabled:false
// and a 403 on the /admin routes, learning nothing about the flag.

async function callerFacts(userId: string) {
  const [me] = await db
    .select({ role: users.role, testAsCustomer: users.testAsCustomer, deletedAt: users.deletedAt, testOwnerId: users.testOwnerId, region: users.region })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return me ?? null;
}

export async function indiaPilotRoutes(app: FastifyInstance) {
  app.get("/india-pilot/status", { onRequest: requireAuth }, async (req) => {
    const me = await callerFacts(req.userId!);
    const enabled = indiaCallerAllowed(indiaPilotMode(), me ? { role: me.role, testAsCustomer: me.testAsCustomer, deleted: !!me.deletedAt, testOwnerId: me.testOwnerId } : null);
    return { enabled, region: me ? regionOf(me.region) : "US" };
  });

  async function adminOwner(req: Parameters<typeof testCustomerOwner>[0], reply: { code: (n: number) => { send: (b: unknown) => unknown } }) {
    if (indiaPilotMode() === "off") {
      reply.code(404).send({ error: "not_found" });
      return null;
    }
    const ownerId = await testCustomerOwner(req);
    if (!ownerId) {
      reply.code(403).send({ error: "admin_role_required" });
      return null;
    }
    return ownerId;
  }

  app.get("/admin/india-pilot", { onRequest: requireAuth }, async (req, reply) => {
    const ownerId = await adminOwner(req, reply);
    if (!ownerId) return;
    const mine = await db
      .select({ id: users.id, name: users.businessName, region: users.region, createdAt: users.createdAt })
      .from(users)
      .where(and(eq(users.testOwnerId, ownerId), isNull(users.deletedAt)));
    const [inCount] = await db.select({ n: count() }).from(users).where(eq(users.region, "IN"));
    return {
      mode: indiaPilotMode(),
      minDailyBudgetInr: indiaMinDailyBudgetInr(),
      maxDailyBudgetInr: INDIA_MAX_DAILY_BUDGET_PAISE / 100,
      inAccounts: inCount?.n ?? 0,
      testCustomers: mine.map((m) => ({ id: m.id, name: m.name ?? "Test customer", region: regionOf(m.region), createdAt: m.createdAt })),
      // Facts, not secrets: what is configured server-side that matters to the pilot.
      chargesEnabledForIn: false,
      billingModeForIn: "customer",
    };
  });

  app.post(
    "/admin/india-pilot/test-customers",
    { onRequest: requireAuth, schema: { body: z.object({ name: z.string().trim().min(1).max(120), phone: z.string().max(40).optional() }) } },
    async (req, reply) => {
      const ownerId = await adminOwner(req, reply);
      if (!ownerId) return;
      const { name, phone: rawPhone } = req.body as { name: string; phone?: string };
      const phone = rawPhone?.trim() ? normalizePhone(rawPhone) : null;
      if (rawPhone?.trim() && !phone) return reply.code(400).send({ error: "invalid_phone" });
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(users).where(and(eq(users.testOwnerId, ownerId), isNull(users.deletedAt)));
      if (n >= 50) return reply.code(409).send({ error: "too_many_test_customers" });
      const [row] = await db
        .insert(users)
        .values({
          email: `test-in-${crypto.randomBytes(6).toString("hex")}@test.advault.invalid`,
          passwordHash: await hashSecret(crypto.randomBytes(32).toString("hex")),
          displayName: name,
          businessName: name,
          role: "advertiser",
          testOwnerId: ownerId,
          region: "IN",
          countryCode: "IN",
          currencyCode: "INR",
          phone,
        })
        .returning({ id: users.id, businessName: users.businessName });
      req.log.info({ ownerId, testCustomerId: row!.id }, "india test customer created");
      return reply.code(201).send({ id: row!.id, name: row!.businessName, region: "IN" });
    },
  );

  app.post(
    "/admin/india-pilot/test-customers/:id/region",
    { onRequest: requireAuth, schema: { params: z.object({ id: z.string().uuid() }), body: z.object({ region: z.enum(["US", "IN"]) }) } },
    async (req, reply) => {
      const ownerId = await adminOwner(req, reply);
      if (!ownerId) return;
      const { id } = req.params as { id: string };
      const { region } = req.body as { region: "US" | "IN" };
      const [target] = await db
        .select({ id: users.id, testOwnerId: users.testOwnerId })
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      // Only the admin's OWN test customers: never the admin's login, never a real customer.
      if (!target || target.testOwnerId !== ownerId) return reply.code(404).send({ error: "test_customer_not_found" });
      // Currency is immutable at Google once an ad account exists, so a region
      // (which carries the currency) cannot move once there is a campaign.
      const [c] = await db.select({ n: count() }).from(campaigns).where(eq(campaigns.userId, id));
      if ((c?.n ?? 0) > 0) return reply.code(409).send({ error: "region_locked", detail: "This test customer already has a campaign." });
      await db
        .update(users)
        .set(region === "IN" ? { region, countryCode: "IN", currencyCode: "INR" } : { region, countryCode: "US", currencyCode: "USD" })
        .where(eq(users.id, id));
      return { id, region };
    },
  );
}
