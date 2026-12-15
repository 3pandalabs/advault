"use client";

import { useEffect, useState } from "react";
import { ApiError, getAdminFunnel, getMe, type AdminFunnel, type FunnelCounts } from "@/lib/api/browser";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";

// Admin-only: where visitors drop off, per utm_source / utm_campaign, from
// GET /admin/funnel (which enforces admin itself; this page only hides the UI).
// Visits = landings with a utm tag; the other columns are sign-up cohorts.
// Admins, internal and test accounts are not counted.

const n = (v: number) => new Intl.NumberFormat("en-US").format(v);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (k: number) => iso(new Date(Date.now() - k * 86_400_000));
const rate = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(0)}%` : "—");

function Cells({ r }: { r: FunnelCounts }) {
  return (
    <>
      <td className="px-3 py-2 text-right">{n(r.visits)}</td>
      <td className="px-3 py-2 text-right">
        {n(r.signups)} <span className="text-xs text-zinc-500">{rate(r.signups, r.visits)}</span>
      </td>
      <td className="px-3 py-2 text-right">
        {n(r.firstCampaign)} <span className="text-xs text-zinc-500">{rate(r.firstCampaign, r.signups)}</span>
      </td>
      <td className="px-3 py-2 text-right">
        {n(r.firstAd)} <span className="text-xs text-zinc-500">{rate(r.firstAd, r.firstCampaign)}</span>
      </td>
      <td className="px-3 py-2 text-right">
        {n(r.firstPayment)} <span className="text-xs text-zinc-500">{rate(r.firstPayment, r.firstAd)}</span>
      </td>
    </>
  );
}

const HEAD = ["Visits", "Sign-ups", "First campaign", "First ad made", "First payment"];

export default function AdminFunnelPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(daysAgo(0));
  const [data, setData] = useState<AdminFunnel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [byDay, setByDay] = useState(false);

  useEffect(() => {
    getMe()
      .then((me) => setAllowed(me.role === "admin"))
      .catch(() => setAllowed(false));
  }, []);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    getAdminFunnel(from, to)
      .then((d) => {
        if (live) {
          setData(d);
          setError(null);
        }
      })
      .catch((err) => live && setError(err instanceof ApiError ? err.code : "request_failed"));
    return () => {
      live = false;
    };
  }, [allowed, from, to]);

  if (allowed === null) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (!allowed) return <p className="text-sm text-zinc-400">This page is for AdVault admins.</p>;

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Funnel by source</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Visits, then the people who signed up in the range and how far they got. Percentages are step to step.
          Admin, internal and test accounts are not counted; sign-ups before the source was recorded show as
          untagged.
        </p>
      </div>
      <div className="mb-4 flex flex-wrap items-end gap-3 text-sm">
        <label className="text-zinc-400">
          From <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="ml-1 rounded border border-white/10 bg-transparent px-2 py-1 text-zinc-100" />
        </label>
        <label className="text-zinc-400">
          To <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="ml-1 rounded border border-white/10 bg-transparent px-2 py-1 text-zinc-100" />
        </label>
        <label className="flex items-center gap-2 text-zinc-400">
          <input type="checkbox" checked={byDay} onChange={(e) => setByDay(e.target.checked)} /> Per day
        </label>
      </div>
      {error && (
        <p className="mb-4 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-200">
          Could not load ({error === "invalid_range" ? "ranges are at most 366 days" : error}).
        </p>
      )}
      {!data && !error && <p className="text-sm text-zinc-500">Loading…</p>}
      {data && (
        <Card>
          <CardTitle>{byDay ? "Per day" : "Whole range"}</CardTitle>
          <CardDescription>{data.from} to {data.to} (UTC days)</CardDescription>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-zinc-500 uppercase">
                  {byDay && <th className="px-3 py-2">Day</th>}
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Campaign</th>
                  {HEAD.map((h) => (
                    <th key={h} className="px-3 py-2 text-right">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(byDay ? data.rows : data.bySource.map((r) => ({ ...r, day: "" }))).map((r, i) => (
                  <tr key={i} className="border-t border-white/5">
                    {byDay && <td className="px-3 py-2 text-zinc-400">{r.day}</td>}
                    <td className="px-3 py-2">{r.source || <span className="text-zinc-500">untagged</span>}</td>
                    <td className="px-3 py-2 break-all">{r.campaign || <span className="text-zinc-500">—</span>}</td>
                    <Cells r={r} />
                  </tr>
                ))}
                {data.rows.length === 0 && (
                  <tr><td colSpan={8} className="px-3 py-4 text-zinc-500">Nothing in this range yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
