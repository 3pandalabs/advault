// Funnel metrics by traffic source, pure half (2026-12-15, migration 0057).
// See lib/funnel/index.ts and routes/funnel.ts.

const MAX_TAG = 64;

/** One utm tag as stored: lowercase, plain characters, at most 64 long; "" when absent or odd. */
export function normaliseUtmTag(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const v = raw.trim().toLowerCase();
  if (!v || v.length > MAX_TAG || !/^[a-z0-9][a-z0-9_.:\-+ ]*$/.test(v)) return "";
  return v;
}

export type Utm = { source: string; medium: string; campaign: string };

export function normaliseUtm(raw: unknown): Utm {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { source: normaliseUtmTag(o.source), medium: normaliseUtmTag(o.medium), campaign: normaliseUtmTag(o.campaign) };
}

/** A landing is counted only when it names a source or a campaign. */
export const hasUtm = (u: Utm) => Boolean(u.source || u.campaign);

/** Bounds rows and abuse of the public beacon. */
export const MAX_VISITS_PER_ROW_DAY = 5000;
export const MAX_ROWS_PER_DAY = 500;

export const DEFAULT_RANGE_DAYS = 30;
export const MAX_RANGE_DAYS = 366;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A valid YYYY-MM-DD day (real calendar date), else null. */
export function parseDay(v: unknown): string | null {
  if (typeof v !== "string" || !DAY_RE.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

/** from/to (inclusive, UTC) with defaults and bounds; null = invalid. */
export function resolveRange(from: unknown, to: unknown, now = new Date()): { from: string; to: string } | null {
  const today = now.toISOString().slice(0, 10);
  const t = to === undefined || to === "" ? today : parseDay(to);
  if (!t) return null;
  const f =
    from === undefined || from === ""
      ? new Date(new Date(`${t}T00:00:00Z`).getTime() - (DEFAULT_RANGE_DAYS - 1) * 86_400_000).toISOString().slice(0, 10)
      : parseDay(from);
  if (!f || f > t) return null;
  const days = (new Date(`${t}T00:00:00Z`).getTime() - new Date(`${f}T00:00:00Z`).getTime()) / 86_400_000 + 1;
  return days > MAX_RANGE_DAYS ? null : { from: f, to: t };
}

export type FunnelCounts = {
  visits: number;
  signups: number;
  firstCampaign: number;
  firstAd: number;
  firstPayment: number;
};

export type FunnelRow = { day: string; source: string; campaign: string } & FunnelCounts;

const ZERO = (): FunnelCounts => ({ visits: 0, signups: 0, firstCampaign: 0, firstAd: 0, firstPayment: 0 });

/** Merge visit rows and sign-up rows (same keys) into one list, newest day first. */
export function mergeFunnel(
  visits: { day: string; source: string; campaign: string; visits: number }[],
  signups: (Omit<FunnelRow, "visits">)[],
): FunnelRow[] {
  const map = new Map<string, FunnelRow>();
  const get = (day: string, source: string, campaign: string) => {
    const k = `${day}\u0000${source}\u0000${campaign}`;
    let r = map.get(k);
    if (!r) map.set(k, (r = { day, source, campaign, ...ZERO() }));
    return r;
  };
  for (const v of visits) get(v.day, v.source, v.campaign).visits += v.visits;
  for (const s of signups) {
    const r = get(s.day, s.source, s.campaign);
    r.signups += s.signups;
    r.firstCampaign += s.firstCampaign;
    r.firstAd += s.firstAd;
    r.firstPayment += s.firstPayment;
  }
  return [...map.values()].sort(
    (a, b) => b.day.localeCompare(a.day) || a.source.localeCompare(b.source) || a.campaign.localeCompare(b.campaign),
  );
}

/** Totals per source+campaign over the whole range, biggest first. */
export function totalsBySource(rows: FunnelRow[]): Omit<FunnelRow, "day">[] {
  const map = new Map<string, Omit<FunnelRow, "day">>();
  for (const r of rows) {
    const k = `${r.source}\u0000${r.campaign}`;
    let t = map.get(k);
    if (!t) map.set(k, (t = { source: r.source, campaign: r.campaign, ...ZERO() }));
    t.visits += r.visits;
    t.signups += r.signups;
    t.firstCampaign += r.firstCampaign;
    t.firstAd += r.firstAd;
    t.firstPayment += r.firstPayment;
  }
  return [...map.values()].sort((a, b) => b.visits - a.visits || b.signups - a.signups);
}
