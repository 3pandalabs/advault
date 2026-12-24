// Ambassador codes (?ref=CODE), browser side (2026-12-23; api lib/ambassador,
// migration 0061). Helpers share a personal link; the person who signs up gets
// NOTHING (Google Play bans incentivised installs), so nothing here may show
// or grant a reward, discount or credit.
//
// The first code seen wins and is kept 30 days in ONE first-party cookie
// `av_ref` on advault.3pandalabs.com (host-only: the website and the Android
// app, which shares Chrome's storage, both read it). It is separate from the
// partner cookie `3pl_ref` (lib/referral.ts); the same ?ref= link feeds both
// and the API decides which program a code belongs to. Sign-up sends the code
// plus a random per-browser device id (stored on the server only as a hash).
// One anonymous click beacon goes to counts.3pandalabs.com/ref/click: the app
// name and the code, nothing about the visitor. Described on /privacy.
// Pure rules are tested by `node scripts/ambassador-check.mjs`.

export const AMBASSADOR_COOKIE = "av_ref";
export const AMBASSADOR_DAYS = 30;
export const AMBASSADOR_SITE = "advault.3pandalabs.com";
export const AMBASSADOR_APP = "advault";
export const AMBASSADOR_CLICK_URL = "https://counts.3pandalabs.com/ref/click";
export const DEVICE_KEY = "av-device";
const CODE_RE = /^[A-Z0-9]{4,20}$/;

/** A code as typed in a link or read from the cookie: trimmed, uppercased, A-Z0-9, 4-20; else null. */
export function cleanAmbassadorCode(v: string | null | undefined): string | null {
  const c = (v ?? "").trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

/** The code in a `document.cookie` string, or null. */
export function ambassadorFromCookies(cookieHeader: string | null | undefined): string | null {
  for (const part of (cookieHeader ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === AMBASSADOR_COOKIE) {
      try {
        return cleanAmbassadorCode(decodeURIComponent(part.slice(i + 1).trim()));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The ?ref= code on this URL (valid shape), whether or not it wins. */
export function ambassadorFromSearch(search: string): string | null {
  try {
    return cleanAmbassadorCode(new URLSearchParams(search).get("ref"));
  } catch {
    return null;
  }
}

/** True on the real site (the click beacon and the Secure flag only apply there). */
export function onRealSite(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === AMBASSADOR_SITE;
}

/**
 * The Set-Cookie value to write for this visit, or null to write nothing:
 * nothing without a valid ?ref=, and nothing when a code is already stored
 * (first code wins, even the same one: the 30 days are not extended).
 */
export function ambassadorCookieToSet(input: { search: string; cookies: string | null | undefined; hostname: string }): string | null {
  const code = ambassadorFromSearch(input.search);
  if (!code) return null;
  if (ambassadorFromCookies(input.cookies)) return null;
  const parts = [`${AMBASSADOR_COOKIE}=${code}`, "Path=/", `Max-Age=${AMBASSADOR_DAYS * 86_400}`, "SameSite=Lax"];
  if (onRealSite(input.hostname)) parts.push("Secure");
  return parts.join("; ");
}

/** Adds &referrer=ref%3DCODE to a Google Play link (read by the Play Install Referrer), when there is a code. */
export function withPlayReferrer(playUrl: string, code: string | null): string {
  if (!code) return playUrl;
  return `${playUrl}${playUrl.includes("?") ? "&" : "?"}referrer=${encodeURIComponent(`ref=${code}`)}`;
}

/** A fresh random device id: 32 hex characters. Stored only in this browser. */
export function newDeviceId(random: (n: number) => Uint8Array): string {
  return Array.from(random(16), (b) => b.toString(16).padStart(2, "0")).join("");
}

// --- browser wrappers (never throw: a referral must not break a page) ------------

export function storedAmbassadorCode(): string | null {
  try {
    return ambassadorFromCookies(document.cookie);
  } catch {
    return null;
  }
}

/** The random per-browser device id, made on first use. The API stores only a hash of it. */
export function deviceId(): string | undefined {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      id = newDeviceId((n) => crypto.getRandomValues(new Uint8Array(n)));
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return undefined;
  }
}

/** On page load: remember the first code and count one anonymous click (production host only). */
export function captureAmbassador(): void {
  try {
    const code = ambassadorFromSearch(window.location.search);
    if (!code) return;
    const set = ambassadorCookieToSet({ search: window.location.search, cookies: document.cookie, hostname: window.location.hostname });
    if (set) document.cookie = set;
    if (!onRealSite(window.location.hostname)) return;
    if (sessionStorage.getItem("av.refClick") === code) return;
    sessionStorage.setItem("av.refClick", code);
    // text/plain keeps it a simple request: no preflight, fire and forget.
    navigator.sendBeacon(AMBASSADOR_CLICK_URL, new Blob([JSON.stringify({ app: AMBASSADOR_APP, code })], { type: "text/plain" }));
  } catch {
    // Storage blocked: no attribution, nothing else changes.
  }
}
