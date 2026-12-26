"use client";

import { useEffect, useState } from "react";
import { ApiError, getAdminFunnelEvents, getMe, type AdminFunnelEvents } from "@/lib/api/browser";

// Admin-only: where visitors and new users drop off, step by step, from
// GET /admin/funnel-events (first-party events, api migration 0063). Counts are
// distinct anonymous browsers per step. Sessions are shown by a short hash only.

const n = (v: number) => new Intl.NumberFormat("en-US").format(v);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (k: number) => iso(new Date(Date.now() - k * 86_400_000));
const pct = (v: number | null) => (v === null ? "—" : `${v}%`);

export default function AdminFunnelStepsPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [from, setFrom] = useState(daysAgo(13));
  const [to, setTo] = useState(daysAgo(0));
  const [data, setData] = useState<AdminFunnelEvents | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getMe()
      .then((me) => setAllowed(me.role === "admin"))
      .catch(() => setAllowed(false));
  }, []);

  useEffect(() => {
    if (!allowed) return;
    let live = true;
    getAdminFunnelEvents(from, to)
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
      <h1 className="text-2xl font-semibold tracking-tight">Funnel steps</h1>
      <p className="mt-1 text-sm text-zinc-400">
        Distinct anonymous browsers that reached each step. No names, emails or IPs are stored; browsers that send
        Do-Not-Track or Global Privacy Control are not counted, and neither are admins.
      </p>
      <div className="mt-4 flex gap-3 text-sm">
        <label>
          From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded border border-white/15 bg-transparent px-2 py-1" />
        </label>
        <label>
          To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded border border-white/15 bg-transparent px-2 py-1" />
        </label>
      </div>
      {error && <p className="mt-4 text-sm text-red-300">Could not load ({error}).</p>}
      {data && (
        <>
          <table className="mt-6 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-zinc-500">
                <th className="px-3 py-2">Step</th>
                <th className="px-3 py-2 text-right">Browsers</th>
                <th className="px-3 py-2 text-right">of first</th>
                <th className="px-3 py-2 text-right">of previous</th>
              </tr>
            </thead>
            <tbody>
              {data.dropOff.map((r) => (
                <tr key={r.key} className="border-t border-white/10">
                  <td className="px-3 py-2 font-mono text-xs">{r.key}</td>
                  <td className="px-3 py-2 text-right">{n(r.sessions)}</td>
                  <td className="px-3 py-2 text-right">{pct(r.ofFirst)}</td>
                  <td className="px-3 py-2 text-right">{pct(r.ofPrev)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2 className="mt-10 text-lg font-semibold">Last {data.sessions.length} anonymous sessions</h2>
          <ul className="mt-3 space-y-3">
            {data.sessions.map((s) => (
              <li key={s.session} className="rounded-lg border border-white/10 p-3 text-xs">
                <p className="text-zinc-400">
                  <span className="font-mono">{s.session}</span> · {new Date(s.startedAt).toLocaleString()}
                  {s.user ? ` · ${s.user}` : ""}
                </p>
                <p className="mt-1 leading-6 text-zinc-200">
                  {s.events.map((e, i) => (
                    <span key={i} className="mr-2 inline-block">
                      {e.event}
                      {e.step ? `:${e.step}` : ""}
                      {Object.keys(e.props ?? {}).length > 0 ? `(${Object.values(e.props).join(",")})` : ""}{" "}
                      <span className="text-zinc-500">{e.at}</span>
                    </span>
                  ))}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
