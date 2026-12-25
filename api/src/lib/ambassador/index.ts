// Ambassador referral program: the database side. Rules are pure in
// ./policy.ts (tested); aggregates for GET /metrics are in ./metrics.ts.
//
// Never grants a user anything: these columns only feed the aggregate in
// GET /metrics, which 3PandaLabs uses to pay ambassadors by hand.
//
// Functions take the database as a parameter (no db/index import) so they run
// against PGlite in tests.

import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { env } from "../../env.js";
import type { Db } from "../sharedAccount/index.js";
import {
  AMBASSADOR_CHECK_TIMEOUT_MS,
  AMBASSADOR_IP_BURST_HOURS,
  cleanAmbassadorCode,
  cleanDeviceId,
  networkPrefix,
  shouldTag,
  signupFlagReason,
} from "./policy.js";

type Row = Record<string, unknown>;
async function rows<T extends Row>(db: Db, q: ReturnType<typeof sql>): Promise<T[]> {
  const r = (await db.execute(q)) as unknown as { rows: T[] };
  return r.rows;
}

// --- hashing -------------------------------------------------------------------

function saltedHash(kind: string, value: string): string {
  return createHmac("sha256", env.JWT_SECRET).update(`ambassador|${kind}|${value}`).digest("hex").slice(0, 32);
}

/** Salted hash of the browser's random device id, or null for a missing/odd one. */
export function hashDevice(deviceId: unknown): string | null {
  const id = cleanDeviceId(deviceId);
  return id ? saltedHash("device", id) : null;
}

/** Salted hash of the IPv4 /24 or IPv6 /48 an address belongs to. */
export function hashNetwork(ip: string | null | undefined): string | null {
  const net = networkPrefix(ip);
  return net ? saltedHash("net", net) : null;
}

// --- the counter's /ref/check ------------------------------------------------------

/**
 * Asks the central counter whether a code is active. Fails OPEN: a timeout,
 * network error or odd answer returns "error", and the sign-up is tagged
 * anyway (shouldTag). Only a clear {active:false} drops the code.
 */
export async function checkAmbassadorCode(
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ active: boolean } | "error"> {
  try {
    const url = `${env.REF_COUNTER_URL}/ref/check?app=advault&code=${encodeURIComponent(code)}`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(AMBASSADOR_CHECK_TIMEOUT_MS) });
    if (!res.ok) return "error";
    const body = (await res.json()) as { active?: unknown };
    return typeof body?.active === "boolean" ? { active: body.active } : "error";
  } catch {
    return "error";
  }
}

// --- sign-up -------------------------------------------------------------------------

/**
 * After the sign-up insert. Stores the device / network hashes for every new
 * account (so a later referred sign-up can be matched against it), and, when a
 * valid code came with the sign-up, tags the account ONCE and runs the sign-up
 * fraud flags. The tag is never changed afterwards: every UPDATE is guarded by
 * "ambassador_tagged_at is null". Never throws into the caller's sign-up
 * (the route catches). A code that is really a partner code (lib/referrals,
 * same ?ref= link) is not an ambassador code.
 */
export async function recordSignup(
  db: Db,
  userId: string,
  input: { ref?: unknown; deviceId?: unknown; ip?: string | null },
  fetchImpl: typeof fetch = fetch,
): Promise<{ tagged: boolean; flagReason: string | null }> {
  const deviceHash = hashDevice(input.deviceId);
  const netHash = hashNetwork(input.ip);
  let code = cleanAmbassadorCode(input.ref);
  if (code) {
    const partner = await rows(db, sql`select 1 from referral_partners where code = ${code} limit 1`);
    if (partner.length) code = null;
  }
  if (code && !shouldTag(await checkAmbassadorCode(code, fetchImpl))) code = null;

  const updated = await rows<{ id: string }>(
    db,
    sql`update users set device_hash = ${deviceHash}, signup_net_hash = ${netHash},
          ambassador_code = ${code}, ambassador_tagged_at = ${code ? sql`now()` : null}
        where id = ${userId} and ambassador_tagged_at is null and device_hash is null and signup_net_hash is null
        returning id`,
  );
  if (!updated.length || !code) return { tagged: false, flagReason: null };

  let earlierOnDevice = 0;
  if (deviceHash) {
    const [r] = await rows<{ n: number }>(
      db,
      sql`select count(*)::int as n from users where device_hash = ${deviceHash} and id <> ${userId}
            and created_at <= (select created_at from users where id = ${userId})`,
    );
    earlierOnDevice = Number(r?.n ?? 0);
  }
  let earlierBurst = 0;
  if (netHash) {
    const [r] = await rows<{ n: number }>(
      db,
      sql`select count(*)::int as n from users
          where ambassador_code = ${code} and signup_net_hash = ${netHash} and id <> ${userId}
            and created_at >= now() - make_interval(hours => ${AMBASSADOR_IP_BURST_HOURS})
            and created_at <= (select created_at from users where id = ${userId})`,
    );
    earlierBurst = Number(r?.n ?? 0);
  }
  const reason = signupFlagReason({ referred: true, earlierAccountsOnDevice: earlierOnDevice, earlierBurstSignups: earlierBurst });
  if (reason) {
    await db.execute(
      sql`update users set ambassador_flag = true, ambassador_flag_reason = ${reason} where id = ${userId} and not ambassador_flag`,
    );
  }
  return { tagged: true, flagReason: reason };
}

// --- activation ------------------------------------------------------------------------

/** Sets activated_at once: the user's first ad went live. */
export async function markActivated(db: Db, userId: string): Promise<void> {
  await db.execute(sql`update users set activated_at = now() where id = ${userId} and activated_at is null`);
}

/** Sets first_video_approved_at once: the owner's first video approval. Never called for a render. */
export async function markVideoApproved(db: Db, userId: string): Promise<void> {
  await db.execute(sql`update users set first_video_approved_at = now() where id = ${userId} and first_video_approved_at is null`);
}

/** Never throws: bookkeeping must not fail an approval. */
export async function markVideoApprovedSafely(db: Db, userId: string, log?: (m: string) => void): Promise<void> {
  try {
    await markVideoApproved(db, userId);
  } catch (err) {
    log?.(`ambassador video approval not recorded: ${(err as Error).message}`);
  }
}

// --- payments and refunds --------------------------------------------------------------

/**
 * A real payment landed (plan invoice paid / campaign creation fee paid).
 * Recorded only for referred users, once per source row. Test-mode payments
 * and zero amounts are never passed in by the callers.
 */
export async function recordPayment(
  db: Db,
  p: { userId: string; sourceKind: "invoice" | "creation_fee"; sourceId: string; stripeRefs?: string[]; renewal?: boolean },
): Promise<void> {
  const refs = [...new Set(p.stripeRefs ?? [])].map(cleanRef).filter(Boolean);
  await db.execute(
    sql`insert into ambassador_payments (user_id, source_kind, source_id, stripe_refs, renewal)
        select id, ${p.sourceKind}, ${p.sourceId}, ${`{${refs.join(",")}}`}::text[], ${p.renewal === true}
        from users where id = ${p.userId} and ambassador_code is not null
        on conflict (source_kind, source_id) do nothing`,
  );
  // The second paid period (a later-period invoice): stamp once, and only when its payment row exists.
  if (p.renewal === true && p.sourceKind === "invoice") {
    await db.execute(
      sql`update users set second_payment_at = now()
          where id = ${p.userId} and second_payment_at is null
            and exists (select 1 from ambassador_payments where source_kind = 'invoice' and source_id = ${p.sourceId} and user_id = ${p.userId})`,
    );
  }
}

/** Never throws: an ambassador bookkeeping failure must not fail a payment webhook. */
export async function recordPaymentSafely(db: Db, p: Parameters<typeof recordPayment>[1], log?: (m: string) => void): Promise<void> {
  try {
    await recordPayment(db, p);
  } catch (err) {
    log?.(`ambassador payment not recorded: ${(err as Error).message}`);
  }
}

const cleanRef = (x: string) => x.replace(/[^A-Za-z0-9_]/g, "");

/**
 * charge.refunded / dispute on /webhooks/stripe: marks the matching payments
 * refunded (first time only). Any refund counts, partial or full. Whether it
 * was inside the 14 days is decided by the metrics from refunded_at vs paid_at.
 */
export async function applyReversal(
  db: Db,
  r: { stripeRefs: string[]; amountRefundedMinor?: number; kind: "refund" | "dispute" },
  now = new Date(),
): Promise<{ changed: number }> {
  const refs = [...new Set(r.stripeRefs)].map(cleanRef).filter(Boolean);
  if (!refs.length) return { changed: 0 };
  if (r.kind === "refund" && !(Number(r.amountRefundedMinor ?? 0) > 0)) return { changed: 0 };
  const out = await rows<{ id: string }>(
    db,
    sql`update ambassador_payments set refunded_at = ${now.toISOString()}
        where stripe_refs && ${`{${refs.join(",")}}`}::text[] and refunded_at is null returning id`,
  );
  return { changed: out.length };
}
