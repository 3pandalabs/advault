// Pure Meta Insights parsing (no db), unit-tested in plan.test.ts.

export type MetaDailyRow = {
  date: string;
  impressions: number;
  reach: number;
  linkClicks: number;
  spendMicros: number;
};

export type InsightsRow = {
  date_start?: string;
  impressions?: string;
  reach?: string;
  inline_link_clicks?: string;
  spend?: string;
};

function int(v: string | undefined): number {
  const n = Number.parseInt(v ?? "0", 10);
  return Number.isFinite(n) ? n : 0;
}

/** "12.34" dollars -> micros, without float drift. */
export function spendToMicros(spend: string | undefined): number {
  const m = /^(\d+)(?:\.(\d+))?$/.exec((spend ?? "0").trim());
  if (!m) return 0;
  const frac = (m[2] ?? "").slice(0, 6).padEnd(6, "0");
  return Number(m[1]) * 1_000_000 + Number(frac);
}

export function parseInsights(rows: InsightsRow[]): MetaDailyRow[] {
  return rows
    .filter((r) => !!r.date_start)
    .map((r) => ({
      date: r.date_start!,
      impressions: int(r.impressions),
      reach: int(r.reach),
      linkClicks: int(r.inline_link_clicks),
      spendMicros: spendToMicros(r.spend),
    }));
}

