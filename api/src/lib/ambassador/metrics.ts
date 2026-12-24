// The ambassador aggregate for GET /metrics. Counts only: a code and numbers,
// never a user id, email or anything per person. The SQL mirrors the pure
// rules in ./policy.ts (isQualified) and reads the same constants.

import { sql } from "drizzle-orm";
import { testEmailDomainSql } from "../testMode/testEmailDomain.js";
import type { Db } from "../sharedAccount/index.js";
import { AMBASSADOR_ACTION_POINTS, AMBASSADOR_PAID_WITHIN_DAYS, AMBASSADOR_POINTS_PER_QUALIFIED, AMBASSADOR_REFUND_DAYS } from "./policy.js";

export type AmbassadorRow = { code: string; signups: number; activated: number; qualified: number; flagged: number; actions: AmbassadorActions };
export type AmbassadorActions = { first_ad_launched: number; first_video_approved: number; renewed_second_month: number };

const days = (n: number) => sql.raw(`interval '${Math.trunc(n)} days'`);

/** Our own accounts (admins, test customers, internal, marked test) never count. */
const REAL = sql`u.role = 'advertiser' and u.test_owner_id is null and not u.is_internal and not u.marked_test and u.deleted_at is null and not ${testEmailDomainSql()}`;

export function shapeAmbassadorRows(raw: Array<Record<string, unknown>>): AmbassadorRow[] {
  return raw.map((r) => ({
    code: String(r.code),
    signups: Number(r.signups ?? 0),
    activated: Number(r.activated ?? 0),
    qualified: Number(r.qualified ?? 0),
    flagged: Number(r.flagged ?? 0),
    actions: {
      first_ad_launched: Number(r.act_ad ?? 0),
      first_video_approved: Number(r.act_video ?? 0),
      renewed_second_month: Number(r.act_renewed ?? 0),
    },
  }));
}

export async function ambassadorMetrics(db: Db): Promise<{ referrals: AmbassadorRow[]; ambassadorProgram: { pointsPerQualified: number; actions: string[]; actionPoints: typeof AMBASSADOR_ACTION_POINTS } }> {
  const res = (await db.execute(sql`
    select u.ambassador_code as code,
      count(*)::int as signups,
      count(*) filter (where u.activated_at is not null)::int as activated,
      count(*) filter (where not u.ambassador_flag and exists (
        select 1 from ambassador_payments p
        where p.user_id = u.id
          and p.paid_at >= u.created_at
          and p.paid_at <= u.created_at + ${days(AMBASSADOR_PAID_WITHIN_DAYS)}
          and p.paid_at <= now() - ${days(AMBASSADOR_REFUND_DAYS)}
          and (p.refunded_at is null or p.refunded_at > p.paid_at + ${days(AMBASSADOR_REFUND_DAYS)})
      ))::int as qualified,
      count(*) filter (where u.ambassador_flag)::int as flagged,
      count(*) filter (where not u.ambassador_flag and u.activated_at is not null)::int as act_ad,
      count(*) filter (where not u.ambassador_flag and u.first_video_approved_at is not null)::int as act_video,
      count(*) filter (where not u.ambassador_flag and u.second_payment_at is not null and exists (
        select 1 from ambassador_payments p
        where p.user_id = u.id and p.renewal and p.refunded_at is null
      ))::int as act_renewed
    from users u
    where u.ambassador_code is not null and ${REAL}
    group by u.ambassador_code
    order by u.ambassador_code
  `)) as unknown as { rows: Array<Record<string, unknown>> };
  return { referrals: shapeAmbassadorRows(res.rows), ambassadorProgram: {
      pointsPerQualified: AMBASSADOR_POINTS_PER_QUALIFIED,
      actions: Object.keys(AMBASSADOR_ACTION_POINTS),
      actionPoints: AMBASSADOR_ACTION_POINTS,
    },
  };
}
