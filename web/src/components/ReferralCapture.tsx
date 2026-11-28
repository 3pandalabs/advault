"use client";

import { useEffect } from "react";
import { API_URL } from "@/lib/api/browser";
import { refCookieToSet, refFromCookies, refFromSearch } from "@/lib/referral";

// Mounted once in the root layout. On a ?ref=CODE landing: sets the shared
// first-party referral cookie if none is there yet (first click wins, 60
// days; lib/referral.ts) and counts one click for the partner, unless this
// browser already carries the same code (a reload is not a new click).
// Renders nothing; never breaks a page.
export function ReferralCapture() {
  useEffect(() => {
    try {
      const code = refFromSearch(window.location.search);
      if (!code) return;
      const before = refFromCookies(document.cookie);
      const set = refCookieToSet({ search: window.location.search, cookies: document.cookie, hostname: window.location.hostname });
      if (set) document.cookie = set;
      if (before === code) return;
      void fetch(`${API_URL}/referrals/click`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, app: "advault" }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // cookies blocked: no attribution, nothing else changes
    }
  }, []);
  return null;
}

/** The referral code this browser carries (sent once, at sign-up). */
export function currentReferralCode(): string | undefined {
  try {
    return refFromCookies(document.cookie) ?? undefined;
  } catch {
    return undefined;
  }
}
