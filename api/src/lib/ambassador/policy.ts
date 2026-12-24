// Ambassador referral program: the pure rules (tested in policy.test.ts).
// Database work is in ./index.ts, the /metrics aggregate in ./metrics.ts.
//
// Ambassadors (helpers) share a personal link (?ref=CODE) and are paid by
// 3PandaLabs for each QUALIFIED user who signed up with their code. The person
// who signs up NEVER gets anything: Google Play bans incentivised installs, so
// nothing here may grant a user a reward, discount, credit or feature.
//
// Not the partner commission program (lib/referrals, migration 0052): that one
// pays a share of revenue to a signed-in partner and uses the 3pl_ref cookie.
// This one is paid per customer by hand, and uses the av_ref cookie.
//
// Qualified = signed up with an ambassador code (users.ambassador_code, set
// once at sign-up, never later), AND became a PAYING customer within
// AMBASSADOR_PAID_WITHIN_DAYS of sign-up (first paid plan invoice or first
// paid campaign creation fee), AND that payment was not refunded within
// AMBASSADOR_REFUND_DAYS, AND the account is not flagged.

const DAY_MS = 24 * 60 * 60 * 1000;

// --- config (change here; the SQL in ./metrics.ts reads these same constants) -

/** Points an ambassador earns per qualified AdVault customer. The admin site can edit this later. */
export const AMBASSADOR_POINTS_PER_QUALIFIED = 20;
/** Suggested points per action (0062); the consumer decides what to pay. */
export const AMBASSADOR_ACTION_POINTS = { first_ad_launched: 5, first_video_approved: 3, renewed_second_month: 10 } as const;
/** The first payment must land within this many days of sign-up. */
export const AMBASSADOR_PAID_WITHIN_DAYS = 30;
/** A payment refunded (or disputed) within this many days of being made does not count. Also the hold before it counts. */
export const AMBASSADOR_REFUND_DAYS = 14;
/** IP burst: more than this many referred sign-ups for one code from one network... */
export const AMBASSADOR_IP_BURST_MAX = 3;
/** ...within this many hours flags the extras. */
export const AMBASSADOR_IP_BURST_HOURS = 24;
/** Network prefix lengths hashed for the burst check. */
export const AMBASSADOR_IPV4_PREFIX = 24;
export const AMBASSADOR_IPV6_PREFIX = 48;
/** How long the API waits for the counter's /ref/check before tagging anyway. */
export const AMBASSADOR_CHECK_TIMEOUT_MS = 1500;

export const AMBASSADOR_FLAG_REASONS = ["same_device", "ip_burst"] as const;
export type AmbassadorFlagReason = (typeof AMBASSADOR_FLAG_REASONS)[number];

// --- codes -------------------------------------------------------------------

const CODE_RE = /^[A-Z0-9]{4,20}$/;

/** A code as typed in a link: trimmed, uppercased, A-Z0-9, 4-20 long; else null. */
export function cleanAmbassadorCode(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const c = v.trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

/** The counter's answer to /ref/check: tag unless it clearly says inactive (fails open). */
export function shouldTag(check: { active: boolean } | "error"): boolean {
  return check === "error" ? true : check.active === true;
}

/** The random browser device id: 16-64 url-safe characters, else not used. */
export function cleanDeviceId(v: unknown): string | null {
  return typeof v === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(v) ? v : null;
}

// --- networks ------------------------------------------------------------------

/**
 * The network an IP belongs to, as a string to hash: the /24 of an IPv4
 * address, the /48 of an IPv6 one. Null for anything unparseable. The address
 * itself is never stored, only a salted hash of this prefix.
 */
export function networkPrefix(ip: string | null | undefined): string | null {
  if (!ip) return null;
  let a = ip.trim();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a); // IPv4-mapped IPv6
  if (mapped) a = mapped[1]!;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (v4) {
    const parts = v4.slice(1).map(Number);
    if (parts.some((p) => p > 255)) return null;
    return `${parts[0]}.${parts[1]}.${parts[2]}.0/${AMBASSADOR_IPV4_PREFIX}`;
  }
  if (!a.includes(":") || !/^[0-9a-f:]+$/i.test(a)) return null;
  const halves = a.toLowerCase().split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const keep = AMBASSADOR_IPV6_PREFIX / 16;
  return `${groups.slice(0, keep).map((g) => parseInt(g, 16).toString(16)).join(":")}::/${AMBASSADOR_IPV6_PREFIX}`;
}

// --- fraud ---------------------------------------------------------------------

/** (b) IP burst: `earlier` = referred sign-ups for the same code from the same network in the window, before this one. */
export function ipBurstFlag(earlier: number): boolean {
  return earlier >= AMBASSADOR_IP_BURST_MAX;
}

/** Flag decided at sign-up, for a referred sign-up only. Same device wins when both apply. */
export function signupFlagReason(input: {
  referred: boolean;
  earlierAccountsOnDevice: number;
  earlierBurstSignups: number;
}): AmbassadorFlagReason | null {
  if (!input.referred) return null;
  if (input.earlierAccountsOnDevice > 0) return "same_device";
  if (ipBurstFlag(input.earlierBurstSignups)) return "ip_burst";
  return null;
}

// --- qualification ---------------------------------------------------------------

export type AmbassadorUser = {
  ambassadorCode: string | null;
  ambassadorFlag: boolean;
  createdAt: Date;
};
export type AmbassadorPayment = { paidAt: Date; refundedAt: Date | null };

/** A payment counts when made within the window and not refunded within AMBASSADOR_REFUND_DAYS. */
export function paymentCounts(u: { createdAt: Date }, p: AmbassadorPayment): boolean {
  const sincePaid = p.paidAt.getTime() - u.createdAt.getTime();
  if (sincePaid < 0 || sincePaid > AMBASSADOR_PAID_WITHIN_DAYS * DAY_MS) return false;
  if (p.refundedAt && p.refundedAt.getTime() - p.paidAt.getTime() <= AMBASSADOR_REFUND_DAYS * DAY_MS) return false;
  return true;
}

/**
 * Qualified: tagged, not flagged, and at least one counting payment that has
 * also outlived the refund period (so a refund can't land after we count it).
 */
export function isQualified(u: AmbassadorUser, payments: AmbassadorPayment[], now: Date): boolean {
  if (!u.ambassadorCode || u.ambassadorFlag) return false;
  return payments.some((p) => paymentCounts(u, p) && now.getTime() - p.paidAt.getTime() >= AMBASSADOR_REFUND_DAYS * DAY_MS);
}
