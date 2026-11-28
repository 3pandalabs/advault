// Referral program, pure half (2026-11-28). Everything here is a decision with
// no database or network, so it is unit-tested directly (policy.test.ts). The
// numbers come from config.ts. lib/referrals/index.ts does the I/O.

import { REFERRAL_PROGRAM } from "./config.js";

// ---------------------------------------------------------------------------
// Codes

/** No 0/O, 1/I/L: a code read aloud or copied by hand still works. */
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 8;
const CODE_RE = /^[A-Z0-9]{6,16}$/;

export function generateCode(random: (n: number) => Uint8Array): string {
  const bytes = random(CODE_LENGTH);
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  return out;
}

/** A code as typed or carried in a link/cookie, or null when it can't be one. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const c = raw.trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

// ---------------------------------------------------------------------------
// Self-referral

/**
 * Free-mail domains: two accounts on gmail.com are not the same business, so
 * the same-domain rule skips these. A company domain (acme-plumbing.com)
 * shared by partner and new account counts as a self-referral.
 */
export const FREE_MAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "rocketmail.com", "yahoo.co.uk", "yahoo.co.in", "yahoo.ca",
  "outlook.com", "hotmail.com", "hotmail.co.uk", "live.com", "live.co.uk", "msn.com", "outlook.in",
  "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net",
  "mail.com", "zoho.com", "zohomail.com", "yandex.com", "yandex.ru", "hey.com", "fastmail.com", "tutanota.com",
  "qq.com", "163.com", "rediffmail.com", "comcast.net", "verizon.net", "att.net", "sbcglobal.net", "bellsouth.net",
  "cox.net", "charter.net", "optonline.net", "earthlink.net",
]);

export function emailDomain(email: string): string {
  const at = email.lastIndexOf("@");
  return at < 0 ? "" : email.slice(at + 1).trim().toLowerCase();
}

export type SelfReferral = "same_user" | "same_domain" | null;

/** Why this sign-up may NOT be credited to this partner, or null when it may. */
export function selfReferral(partner: { userId: string; email: string }, customer: { userId: string; email: string }): SelfReferral {
  if (partner.userId === customer.userId) return "same_user";
  const a = emailDomain(partner.email);
  const b = emailDomain(customer.email);
  if (a && a === b && !FREE_MAIL_DOMAINS.has(a)) return "same_domain";
  return null;
}

// ---------------------------------------------------------------------------
// Commission math

/** Our net revenue on a payment: what the customer paid minus what passes through to Google as ad budget. Never negative. */
export function netRevenueMinor(grossMinor: number, passThroughMinor: number): number {
  return Math.max(0, grossMinor - Math.max(0, passThroughMinor));
}

/** The commission on a revenue amount, rounded down to the cent. */
export function commissionMinor(revenueMinor: number, rateBps: number = REFERRAL_PROGRAM.rateBps): number {
  if (!(revenueMinor > 0) || !(rateBps > 0)) return 0;
  return Math.floor((revenueMinor * rateBps) / 10_000);
}

/** UTC calendar months after `d` (Jan 31 + 1 month = Feb 28/29, never Mar 3). */
export function addMonthsUtc(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(y, m, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()),
  );
}

/**
 * Is a payment at `paidAt` inside the commission window? The window opens at
 * the customer's first commissioned payment (`firstPaidAt`; null = this one is
 * the first) and lasts `months`.
 */
export function inCommissionWindow(firstPaidAt: Date | null, paidAt: Date, months: number = REFERRAL_PROGRAM.months): boolean {
  if (!firstPaidAt) return true;
  return paidAt.getTime() < addMonthsUtc(firstPaidAt, months).getTime();
}

export function payableAt(paidAt: Date, holdDays: number = REFERRAL_PROGRAM.holdDays): Date {
  return new Date(paidAt.getTime() + holdDays * 86_400_000);
}

/**
 * A refund on a payment that earned a commission. Stripe reports the
 * CUMULATIVE amount refunded on the charge. The ad budget part is refunded
 * first (unused budget is what customers get back), so only what goes past
 * it cuts into our revenue. Returns the commission's new amount.
 */
export function afterRefund(
  c: { grossMinor: number; revenueMinor: number; rateBps: number },
  amountRefundedMinor: number,
): { refundedRevenueMinor: number; amountMinor: number } {
  const passThrough = c.grossMinor - c.revenueMinor;
  const refundedRevenueMinor = Math.max(0, Math.min(c.revenueMinor, amountRefundedMinor - passThrough));
  return { refundedRevenueMinor, amountMinor: commissionMinor(c.revenueMinor - refundedRevenueMinor, c.rateBps) };
}

/** A refund or dispute only changes a commission still inside its hold. */
export function insideHold(c: { status: string; payableAt: Date }, now: Date): boolean {
  return c.status === "pending" && now.getTime() < c.payableAt.getTime();
}

// ---------------------------------------------------------------------------
// Payouts

export function meetsMinimum(totalMinor: number, min: number = REFERRAL_PROGRAM.minPayoutMinor): boolean {
  return totalMinor >= min;
}

/** W-9 needed: this calendar year's payouts, with this one, reach the threshold. */
export function needsW9(p: { totalMinor: number; paidThisYearMinor: number }, threshold: number = REFERRAL_PROGRAM.w9ThresholdMinor): boolean {
  return p.paidThisYearMinor + p.totalMinor >= threshold;
}

/** "2026-11" -> [start, end) in UTC. Null for anything else. */
export function monthRange(month: string): { start: Date; end: Date } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  return { start: new Date(Date.UTC(y, mo, 1)), end: new Date(Date.UTC(y, mo + 1, 1)) };
}

/** PayPal and Wise both send to an email address. A plain shape check; empty clears it. */
export function payoutEmailProblem(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (v.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return "Enter the email address of your PayPal or Wise account.";
  return null;
}

/** One CSV field: quoted when needed, and a leading = + - @ neutralised so a spreadsheet never runs it as a formula. */
export function csvField(v: string | number | boolean | null | undefined): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

// ---------------------------------------------------------------------------
// Stripe ids on an event object (for refund matching)

const STRIPE_ID_RE = /^(pi|ch|in|cs|py)_[A-Za-z0-9_]+$/;

function idOf(v: unknown): string | null {
  if (typeof v === "string") return STRIPE_ID_RE.test(v) ? v : null;
  if (v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string") return idOf((v as { id: string }).id);
  return null;
}

/**
 * Every PaymentIntent / Charge / Invoice / Checkout Session id on a Stripe
 * object (a session, an invoice, a charge or a dispute), across API versions
 * (invoices from 2025-03-31 list theirs under `payments`). A later refund or
 * dispute names one of these, which is how it finds the commission.
 */
export function stripeRefsOf(obj: unknown): string[] {
  const o = (obj && typeof obj === "object" ? obj : {}) as Record<string, unknown>;
  const out = new Set<string>();
  const add = (v: unknown) => {
    const id = idOf(v);
    if (id) out.add(id);
  };
  add(o.id);
  add(o.payment_intent);
  add(o.charge);
  add(o.invoice);
  add(o.latest_charge);
  const payments = (o.payments as { data?: unknown[] } | undefined)?.data ?? [];
  for (const p of payments) {
    const pay = (p as { payment?: Record<string, unknown> } | null)?.payment ?? {};
    add(pay.payment_intent);
    add(pay.charge);
  }
  return [...out].sort();
}
