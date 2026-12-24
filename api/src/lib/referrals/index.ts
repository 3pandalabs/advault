// Referral program, database half (2026-11-28, migration 0052). AdVault and
// SiteVault share one account store (lib/sharedAccount), so they share one
// program: a partner code works on both sites, a sign-up on either is
// attributed here, and payments on either earn commission here.
//
//   attribution  POST /auth/register and SiteVault's POST
//                /internal/sitevault/accounts pass the 3pl_ref cookie's code;
//                attributeSignup() sets users.referred_by_user_id ONCE.
//   commissions  the three Stripe webhook handlers (purchases, plan invoices,
//                creation fees) and SiteVault's forwarded payments call
//                recordCommission() with OUR revenue on the payment (never
//                the ad budget). Unique per Stripe event and per source row.
//   refunds      charge.refunded / charge.dispute.created on /webhooks/stripe
//                -> applyStripeReversal(), matched on the payment's Stripe ids.
//   payouts      the admin lists payable commissions per partner per month
//                and marks them paid after paying by PayPal/Wise by hand.
//
// Functions take the database as a parameter (no db/index import) so they run
// against PGlite in tests. Nothing here logs an email or an amount.

import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { testEmailDomainSql } from "../testMode/testEmailDomain.js";
import type { Db } from "../sharedAccount/index.js";
import { REFERRAL_PROGRAM } from "./config.js";
import {
  afterRefund,
  commissionMinor,
  generateCode,
  inCommissionWindow,
  insideHold,
  meetsMinimum,
  monthRange,
  needsW9,
  normalizeCode,
  payableAt,
  selfReferral,
  type SelfReferral,
} from "./policy.js";

type Row = Record<string, unknown>;
async function rows<T extends Row>(db: Db, q: ReturnType<typeof sql>): Promise<T[]> {
  const r = (await db.execute(q)) as unknown as { rows: T[] };
  return r.rows;
}
const num = (v: unknown) => Number(v ?? 0);
const date = (v: unknown) => (v instanceof Date ? v : new Date(String(v)));

// ---------------------------------------------------------------------------
// Partners

export type Partner = { userId: string; code: string; payoutEmail: string | null };

/** The account's partner row, made on first visit to "Refer & earn". */
export async function ensurePartner(db: Db, userId: string): Promise<Partner> {
  const existing = await rows<{ code: string; payout_email: string | null }>(
    db,
    sql`select code, payout_email from referral_partners where user_id = ${userId}`,
  );
  if (existing[0]) return { userId, code: existing[0].code, payoutEmail: existing[0].payout_email };
  for (let i = 0; i < 8; i++) {
    const code = generateCode((n) => randomBytes(n));
    const made = await rows<{ code: string }>(
      db,
      sql`insert into referral_partners (user_id, code) values (${userId}, ${code})
          on conflict do nothing returning code`,
    );
    if (made[0]) return { userId, code: made[0].code, payoutEmail: null };
    // Either a code collision (retry) or a racing insert for this user (read it).
    const again = await rows<{ code: string; payout_email: string | null }>(
      db,
      sql`select code, payout_email from referral_partners where user_id = ${userId}`,
    );
    if (again[0]) return { userId, code: again[0].code, payoutEmail: again[0].payout_email };
  }
  throw new Error("could not allocate a referral code");
}

export async function setPayoutEmail(db: Db, userId: string, email: string | null): Promise<void> {
  await ensurePartner(db, userId);
  await db.execute(
    sql`update referral_partners set payout_email = ${email}, updated_at = now() where user_id = ${userId}`,
  );
}

/** A live partner for a code: the account exists, isn't deleted and isn't a test customer. */
export async function partnerForCode(db: Db, raw: unknown): Promise<{ userId: string; email: string } | null> {
  const code = normalizeCode(raw);
  if (!code) return null;
  const r = await rows<{ user_id: string; email: string }>(
    db,
    sql`select p.user_id, u.email from referral_partners p join users u on u.id = p.user_id
        where p.code = ${code} and u.deleted_at is null and u.test_owner_id is null`,
  );
  return r[0] ? { userId: r[0].user_id, email: r[0].email } : null;
}

// ---------------------------------------------------------------------------
// Clicks (counts only)

export async function recordClick(db: Db, raw: unknown, app: "advault" | "sitevault", now = new Date()): Promise<boolean> {
  const partner = await partnerForCode(db, raw);
  if (!partner) return false;
  const day = now.toISOString().slice(0, 10);
  await db.execute(
    sql`insert into referral_clicks (partner_user_id, day, app, clicks) values (${partner.userId}, ${day}, ${app}, 1)
        on conflict (partner_user_id, day, app) do update set clicks = referral_clicks.clicks + 1`,
  );
  return true;
}

// ---------------------------------------------------------------------------
// Attribution

export type AttributionResult = "attributed" | "no_code" | "unknown_code" | "already_referred" | NonNullable<SelfReferral>;

/**
 * Credit a NEW account to the partner whose code it arrived with. Once only:
 * an account that already has a referrer keeps it (and the 0052 trigger
 * refuses any change at the database too).
 */
export async function attributeSignup(db: Db, customerUserId: string, rawCode: unknown, now = new Date()): Promise<AttributionResult> {
  if (rawCode == null || rawCode === "") return "no_code";
  const partner = await partnerForCode(db, rawCode);
  if (!partner) return "unknown_code";
  const [customer] = await rows<{ email: string }>(db, sql`select email from users where id = ${customerUserId}`);
  if (!customer) return "unknown_code";
  const blocked = selfReferral(partner, { userId: customerUserId, email: customer.email });
  if (blocked) return blocked;
  const set = await rows<{ id: string }>(
    db,
    sql`update users set referred_by_user_id = ${partner.userId}, referred_at = ${now.toISOString()}
        where id = ${customerUserId} and referred_by_user_id is null returning id`,
  );
  return set[0] ? "attributed" : "already_referred";
}

// ---------------------------------------------------------------------------
// Commissions

export type PaymentInput = {
  customerUserId: string;
  app: "advault" | "sitevault";
  sourceKind: "purchase" | "invoice" | "payment" | "sitevault";
  sourceId: string;
  stripeEventId: string;
  stripeRefs: string[];
  currency: string;
  /** What the customer paid on this payment. */
  grossMinor: number;
  /** OUR net revenue on it: gross minus any ad budget that passes through to Google. */
  revenueMinor: number;
  paidAt?: Date;
  /** Admin test-mode charges (metadata test_mode=1) never earn commission. */
  testMode?: boolean;
};

export type CommissionResult =
  | { status: "created"; id: string; amountMinor: number }
  | { status: "duplicate" }
  | { status: "skipped"; reason: string };

/**
 * One commission for a paid payment of a referred customer. Never throws for
 * an ordinary "no": returns skipped. Idempotent on the Stripe event id and on
 * the source row.
 */
export async function recordCommission(db: Db, p: PaymentInput, now = new Date()): Promise<CommissionResult> {
  if (p.testMode) return { status: "skipped", reason: "test_mode" };
  if (p.currency !== REFERRAL_PROGRAM.currency) return { status: "skipped", reason: "currency" };
  if (!p.stripeEventId) return { status: "skipped", reason: "no_event_id" };
  const revenue = Math.max(0, Math.min(p.revenueMinor, p.grossMinor));
  if (revenue <= 0) return { status: "skipped", reason: "no_revenue" };

  const [c] = await rows<{
    referred_by_user_id: string | null;
    role: string;
    is_internal: boolean;
    marked_test: boolean;
    test_email: boolean;
    test_owner_id: string | null;
    deleted_at: Date | null;
  }>(
    db,
    sql`select referred_by_user_id, role, is_internal, marked_test, ${testEmailDomainSql()} as test_email, test_owner_id, deleted_at
        from users where id = ${p.customerUserId}`,
  );
  if (!c?.referred_by_user_id) return { status: "skipped", reason: "not_referred" };
  if (c.role === "admin" || c.is_internal || c.marked_test || c.test_email || c.test_owner_id) return { status: "skipped", reason: "not_a_customer" };
  if (c.referred_by_user_id === p.customerUserId) return { status: "skipped", reason: "self" };
  const [partner] = await rows<{ deleted_at: Date | null }>(db, sql`select deleted_at from users where id = ${c.referred_by_user_id}`);
  if (!partner || partner.deleted_at) return { status: "skipped", reason: "partner_gone" };

  const paidAt = p.paidAt && p.paidAt.getTime() < now.getTime() ? p.paidAt : now;
  const [first] = await rows<{ first: Date | null }>(
    db,
    sql`select min(customer_paid_at) as first from referral_commissions where customer_user_id = ${p.customerUserId}`,
  );
  const firstPaidAt = first?.first ? date(first.first) : null;
  if (!inCommissionWindow(firstPaidAt, paidAt)) return { status: "skipped", reason: "window_over" };

  const amount = commissionMinor(revenue, REFERRAL_PROGRAM.rateBps);
  if (amount <= 0) return { status: "skipped", reason: "zero" };
  const refs = `{${[...new Set(p.stripeRefs)].map((r) => r.replace(/[^A-Za-z0-9_]/g, "")).join(",")}}`;
  const made = await rows<{ id: string }>(
    db,
    sql`insert into referral_commissions
          (partner_user_id, customer_user_id, app, source_kind, source_id, stripe_event_id, stripe_refs,
           currency_code, gross_minor, revenue_minor, rate_bps, original_amount_minor, amount_minor,
           customer_paid_at, payable_at)
        values (${c.referred_by_user_id}, ${p.customerUserId}, ${p.app}, ${p.sourceKind}, ${p.sourceId},
           ${p.stripeEventId}, ${refs}::text[], ${p.currency}, ${p.grossMinor}, ${revenue},
           ${REFERRAL_PROGRAM.rateBps}, ${amount}, ${amount}, ${paidAt.toISOString()},
           ${payableAt(paidAt, REFERRAL_PROGRAM.holdDays).toISOString()})
        on conflict do nothing returning id`,
  );
  if (!made[0]) return { status: "duplicate" };
  return { status: "created", id: made[0].id, amountMinor: amount };
}

/** recordCommission for a webhook: never throws, so a referral problem can never fail a payment. */
export async function recordCommissionSafely(db: Db, p: PaymentInput, log: (m: string) => void): Promise<void> {
  try {
    const r = await recordCommission(db, p);
    if (r.status === "created") log(`referral commission created (${p.sourceKind})`);
  } catch (err) {
    log(`referral commission failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export type ReversalInput = {
  kind: "refund" | "dispute";
  stripeRefs: string[];
  /** refund: the charge's cumulative amount refunded. */
  amountRefundedMinor?: number;
};

/**
 * A refund or chargeback on a payment that earned a commission. Inside the
 * hold: a dispute reverses it; a refund cuts it by the refunded share of OUR
 * revenue (ad budget refunded first) and reverses it once nothing is left.
 * After the hold (payable or paid) nothing changes: the program pays on
 * what stuck for 30 days. Idempotent (cumulative amounts, terminal status).
 */
export async function applyStripeReversal(db: Db, r: ReversalInput, now = new Date()): Promise<{ changed: number }> {
  const refs = [...new Set(r.stripeRefs)].map((x) => x.replace(/[^A-Za-z0-9_]/g, "")).filter(Boolean);
  if (!refs.length) return { changed: 0 };
  const found = await rows<{
    id: string;
    status: string;
    payable_at: Date;
    gross_minor: number;
    revenue_minor: number;
    rate_bps: number;
  }>(
    db,
    sql`select id, status, payable_at, gross_minor, revenue_minor, rate_bps from referral_commissions
        where stripe_refs && ${`{${refs.join(",")}}`}::text[]`,
  );
  let changed = 0;
  for (const c of found) {
    if (!insideHold({ status: c.status, payableAt: date(c.payable_at) }, now)) continue;
    if (r.kind === "dispute") {
      await db.execute(
        sql`update referral_commissions set status = 'reversed', amount_minor = 0, reversed_at = ${now.toISOString()},
            reversal_reason = 'dispute', updated_at = now() where id = ${c.id} and status = 'pending'`,
      );
      changed++;
      continue;
    }
    const next = afterRefund(
      { grossMinor: num(c.gross_minor), revenueMinor: num(c.revenue_minor), rateBps: num(c.rate_bps) },
      num(r.amountRefundedMinor),
    );
    const reversed = next.amountMinor === 0;
    await db.execute(
      sql`update referral_commissions set amount_minor = ${next.amountMinor},
          refunded_revenue_minor = ${next.refundedRevenueMinor},
          status = ${reversed ? "reversed" : "pending"},
          reversed_at = ${reversed ? now.toISOString() : null},
          reversal_reason = ${reversed ? "refund" : null}, updated_at = now()
          where id = ${c.id} and status = 'pending'`,
    );
    changed++;
  }
  return { changed };
}

/** pending -> payable once the hold is over. Run before any read. */
export async function promotePayable(db: Db, now = new Date()): Promise<void> {
  await db.execute(
    sql`update referral_commissions set status = 'payable', updated_at = now()
        where status = 'pending' and payable_at <= ${now.toISOString()}`,
  );
}

// ---------------------------------------------------------------------------
// Partner dashboard

export type PartnerSummary = {
  code: string;
  payoutEmail: string | null;
  clicks: number;
  signups: number;
  payingCustomers: number;
  pendingMinor: number;
  payableMinor: number;
  paidMinor: number;
  currency: string;
};

export async function partnerSummary(db: Db, userId: string, now = new Date()): Promise<PartnerSummary> {
  const partner = await ensurePartner(db, userId);
  await promotePayable(db, now);
  const [s] = await rows<Row>(
    db,
    sql`select
          (select coalesce(sum(clicks), 0) from referral_clicks where partner_user_id = ${userId}) as clicks,
          (select count(*) from users where referred_by_user_id = ${userId}) as signups,
          (select count(distinct customer_user_id) from referral_commissions
             where partner_user_id = ${userId} and status <> 'reversed') as paying,
          (select coalesce(sum(amount_minor), 0) from referral_commissions where partner_user_id = ${userId} and status = 'pending') as pending,
          (select coalesce(sum(amount_minor), 0) from referral_commissions where partner_user_id = ${userId} and status = 'payable') as payable,
          (select coalesce(sum(amount_minor), 0) from referral_commissions where partner_user_id = ${userId} and status = 'paid') as paid`,
  );
  return {
    code: partner.code,
    payoutEmail: partner.payoutEmail,
    clicks: num(s?.clicks),
    signups: num(s?.signups),
    payingCustomers: num(s?.paying),
    pendingMinor: num(s?.pending),
    payableMinor: num(s?.payable),
    paidMinor: num(s?.paid),
    currency: REFERRAL_PROGRAM.currency,
  };
}

// ---------------------------------------------------------------------------
// Admin payouts

export type PayoutRow = {
  partnerUserId: string;
  partnerEmail: string;
  code: string;
  payoutEmail: string | null;
  commissions: number;
  totalMinor: number;
  meetsMinimum: boolean;
  paidThisYearMinor: number;
  needsW9: boolean;
};

/**
 * Payable commissions per partner for a month: everything whose hold ended
 * before the month's end and that hasn't been paid. Partners under the
 * minimum are listed (meetsMinimum false) and roll over.
 */
export async function payoutsForMonth(db: Db, month: string, now = new Date()): Promise<PayoutRow[] | null> {
  const range = monthRange(month);
  if (!range) return null;
  await promotePayable(db, now);
  const yearStart = new Date(Date.UTC(range.start.getUTCFullYear(), 0, 1)).toISOString();
  const yearEnd = new Date(Date.UTC(range.start.getUTCFullYear() + 1, 0, 1)).toISOString();
  const list = await rows<Row>(
    db,
    sql`select c.partner_user_id, u.email, p.code, p.payout_email,
               count(*)::int as n, sum(c.amount_minor)::int as total,
               coalesce((select sum(x.amount_minor) from referral_commissions x
                  where x.partner_user_id = c.partner_user_id and x.status = 'paid'
                    and x.payout_at >= ${yearStart} and x.payout_at < ${yearEnd}), 0)::int as paid_year
        from referral_commissions c
        join users u on u.id = c.partner_user_id
        left join referral_partners p on p.user_id = c.partner_user_id
        where c.status = 'payable' and c.payable_at < ${range.end.toISOString()}
        group by c.partner_user_id, u.email, p.code, p.payout_email
        order by total desc`,
  );
  return list.map((r) => {
    const totalMinor = num(r.total);
    const paidThisYearMinor = num(r.paid_year);
    return {
      partnerUserId: String(r.partner_user_id),
      partnerEmail: String(r.email),
      code: String(r.code ?? ""),
      payoutEmail: (r.payout_email as string | null) ?? null,
      commissions: num(r.n),
      totalMinor,
      meetsMinimum: meetsMinimum(totalMinor),
      paidThisYearMinor,
      needsW9: needsW9({ totalMinor, paidThisYearMinor }),
    };
  });
}

/** Mark a partner's payable commissions for the month paid. Idempotent: a second call finds nothing. */
export async function markPaid(
  db: Db,
  input: { partnerUserId: string; month: string; payoutRef?: string | null },
  now = new Date(),
): Promise<{ commissions: number; totalMinor: number } | null> {
  const range = monthRange(input.month);
  if (!range) return null;
  await promotePayable(db, now);
  const done = await rows<{ amount_minor: number }>(
    db,
    sql`update referral_commissions set status = 'paid', payout_at = ${now.toISOString()},
            payout_ref = ${input.payoutRef ?? null}, updated_at = now()
        where partner_user_id = ${input.partnerUserId} and status = 'payable' and payable_at < ${range.end.toISOString()}
        returning amount_minor`,
  );
  return { commissions: done.length, totalMinor: done.reduce((n, r) => n + num(r.amount_minor), 0) };
}

/** Admin escape hatch: a refund Stripe's ids couldn't be matched to. Only before payout. */
export async function reverseCommission(db: Db, id: string, reason: string, now = new Date()): Promise<boolean> {
  const r = await rows<{ id: string }>(
    db,
    sql`update referral_commissions set status = 'reversed', amount_minor = 0, reversed_at = ${now.toISOString()},
            reversal_reason = ${reason.slice(0, 200)}, updated_at = now()
        where id = ${id} and status in ('pending','payable') returning id`,
  );
  return Boolean(r[0]);
}

/** True when `code` (any case) is an existing partner code OR is already tagged as an ambassador code on a user. Boolean only. */
export async function partnerCodeExists(db: Db, code: string): Promise<boolean> {
  const c = code.toUpperCase();
  const r = await db.execute(
    sql`select 1 as x from referral_partners where code = ${c}
        union all select 1 as x from users where ambassador_code = ${c} limit 1`,
  );
  const rows = (r as unknown as { rows?: unknown[] }).rows ?? (r as unknown as unknown[]);
  return rows.length > 0;
}
