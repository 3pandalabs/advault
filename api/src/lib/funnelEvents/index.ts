import { sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  FUNNEL_ORDER,
  RETENTION_DAYS,
  dropOff,
  relativeSeconds,
  shortHash,
  type Browser,
  type Device,
  type EventsBody,
} from "./policy.js";

// Funnel events, I/O half (2026-12-26, migration 0063). See policy.ts.

export async function recordEvents(
  body: EventsBody,
  ctx: { userId: string | null; device: Device; browser: Browser },
): Promise<number> {
  for (const e of body.events) {
    await db.execute(sql`
      insert into funnel_events (anon_id, user_id, event, step, props, device, browser)
      values (${body.anonId}, ${ctx.userId}, ${e.event}, ${e.step === undefined ? null : String(e.step)},
              ${JSON.stringify(e.props ?? {})}::jsonb, ${ctx.device}, ${ctx.browser})`);
  }
  return body.events.length;
}

export async function purgeOldEvents(days = RETENTION_DAYS): Promise<number> {
  const r = await db.execute(sql`delete from funnel_events where created_at < now() - make_interval(days => ${days})`);
  return r.rowCount ?? 0;
}

/** Daily; the API is the only process that needs it. */
export function startFunnelEventsPurge(intervalMs = 24 * 60 * 60 * 1000): void {
  const tick = () => purgeOldEvents().catch((err) => console.warn("funnel_events purge failed", String(err)));
  setTimeout(tick, 60_000).unref();
  setInterval(tick, intervalMs).unref();
}

export async function funnelEventsReport(from: string, to: string) {
  const perDay = await db.execute<{ day: string; event: string; events: number; sessions: number }>(sql`
    select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day, event,
           count(*)::int as events, count(distinct anon_id)::int as sessions
    from funnel_events
    where created_at >= ${from}::date and created_at < (${to}::date + 1)
    group by 1, 2 order by 1, 2`);

  const per = await db.execute<{ key: string; sessions: number }>(sql`
    select case when step is not null then event || ':' || step else event end as key,
           count(distinct anon_id)::int as sessions
    from funnel_events
    where created_at >= ${from}::date and created_at < (${to}::date + 1)
    group by 1`);
  const counts = new Map(per.rows.map((r) => [r.key, Number(r.sessions)]));
  const order: string[] = [];
  for (const ev of FUNNEL_ORDER) {
    if (ev === "wizard_step_view" || ev === "wizard_step_next") {
      for (const s of [1, 2, 3, 4]) order.push(`${ev}:${s}`);
    } else order.push(ev);
  }

  const recent = await db.execute<{
    anon_id: string;
    user_id: string | null;
    event: string;
    step: string | null;
    props: unknown;
    created_at: Date | string;
  }>(sql`
    select e.anon_id, e.user_id, e.event, e.step, e.props, e.created_at
    from funnel_events e
    join (select anon_id from funnel_events group by anon_id order by max(created_at) desc limit 50) s using (anon_id)
    order by e.created_at asc`);
  const bySession = new Map<string, typeof recent.rows>();
  for (const r of recent.rows) bySession.set(r.anon_id, [...(bySession.get(r.anon_id) ?? []), r]);
  const sessions = [...bySession.entries()]
    .map(([anon, rows]) => {
      const first = new Date(rows[0]!.created_at);
      const last = new Date(rows[rows.length - 1]!.created_at);
      return {
        last,
        session: {
          session: shortHash(anon),
          user: rows.some((r) => r.user_id) ? `signed-in:${shortHash(rows.find((r) => r.user_id)!.user_id!)}` : null,
          startedAt: first.toISOString(),
          events: rows.slice(0, 80).map((r) => ({
            event: r.event,
            step: r.step,
            props: r.props,
            at: relativeSeconds(first, new Date(r.created_at)),
          })),
        },
      };
    })
    .sort((a, b) => b.last.getTime() - a.last.getTime())
    .map((x) => x.session);

  return {
    from,
    to,
    perDay: perDay.rows.map((r) => ({ ...r, events: Number(r.events), sessions: Number(r.sessions) })),
    dropOff: dropOff(order, counts),
    sessions,
  };
}
