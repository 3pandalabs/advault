"use client";

import { API_URL } from "@/lib/api/browser";

// Funnel by traffic source (2026-12-15, api migration 0057, lib/funnel). When a
// page here loads with utm_source or utm_campaign we (1) report the landing ONCE
// per browser session (POST /track/landing: counts only, no IP / user agent /
// visitor id stored) and (2) remember the FIRST-touch tags for 30 days in
// localStorage (not a cookie) so a sign-up can say where it came from
// (POST /auth/register utm). First touch wins: later links do not overwrite
// it until it expires. Every storage access is wrapped (private windows throw).

const KEY = "av_utm_first";
const SESSION_KEY = "av_utm_landing";
const DAYS = 30;
const TAG_RE = /^[A-Za-z0-9][A-Za-z0-9_.:\-+ ]{0,63}$/;

export type Utm = { source?: string; medium?: string; campaign?: string };

export function utmFromSearch(search: string): Utm | null {
  try {
    const q = new URLSearchParams(search);
    const pick = (k: string) => {
      const v = q.get(k)?.trim();
      return v && TAG_RE.test(v) ? v.toLowerCase() : undefined;
    };
    const u: Utm = { source: pick("utm_source"), medium: pick("utm_medium"), campaign: pick("utm_campaign") };
    return u.source || u.campaign ? u : null;
  } catch {
    return null;
  }
}

export function rememberedUtm(now = Date.now()): Utm | undefined {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return undefined;
    const o = JSON.parse(raw) as { u?: Utm; at?: unknown };
    if (!o.u || typeof o.at !== "number" || now - o.at > DAYS * 86_400_000) {
      window.localStorage.removeItem(KEY);
      return undefined;
    }
    return o.u;
  } catch {
    return undefined;
  }
}

export function trackUtmLanding(): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname.startsWith("/dashboard/admin")) return;
  const u = utmFromSearch(window.location.search);
  if (!u) return;
  try {
    if (!rememberedUtm()) window.localStorage.setItem(KEY, JSON.stringify({ u, at: Date.now() }));
  } catch {
    // storage blocked: sign-up attribution is simply skipped
  }
  try {
    if (window.sessionStorage.getItem(SESSION_KEY)) return;
    window.sessionStorage.setItem(SESSION_KEY, "1");
  } catch {
    // no session storage: the API's own caps still bound repeats
  }
  void fetch(`${API_URL}/track/landing`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(u),
    keepalive: true,
  }).catch(() => {});
}
