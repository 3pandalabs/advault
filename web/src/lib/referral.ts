// Referral program, browser side (2026-11-28; api lib/referrals, migration 0052).
//
// A partner's link is https://advault.3pandalabs.com/?ref=CODE (or the same on
// sitevault.3pandalabs.com). The first visit with a code sets ONE first-party
// cookie, `3pl_ref=CODE`, for 60 days on .3pandalabs.com, so AdVault and
// SiteVault read the same one (SiteVault's Worker sets and reads the same
// name, same rules). FIRST CLICK WINS: a cookie already there is never
// replaced, by another partner's link or the same one. Sign-up sends the code
// (POST /auth/register referralCode) and the API decides once and for all.
// The cookie holds only the code: no visitor id. Clicks are counted as
// totals (POST /referrals/click), no IP stored. Described on /privacy.
// Pure rules are tested by `node scripts/referral-check.mjs`.

export const REF_COOKIE = "3pl_ref";
export const REF_COOKIE_DAYS = 60;
export const REF_PARENT_DOMAIN = "3pandalabs.com";
const CODE_RE = /^[A-Z0-9]{6,16}$/;

export function normalizeRefCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const c = raw.trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

/** The code in a `document.cookie` string, or null. */
export function refFromCookies(cookieHeader: string | null | undefined): string | null {
  for (const part of (cookieHeader ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === REF_COOKIE) return normalizeRefCode(decodeURIComponent(part.slice(i + 1).trim()));
  }
  return null;
}

/**
 * The Set-Cookie value to write for this visit, or null to write nothing.
 * Nothing when the URL has no valid ?ref=, or when a referral cookie is
 * already there (first click wins). Domain = the parent domain on our own
 * hosts, so both apps share it; host-only anywhere else (localhost).
 */
export function refCookieToSet(input: { search: string; cookies: string | null | undefined; hostname: string }): string | null {
  let code: string | null = null;
  try {
    code = normalizeRefCode(new URLSearchParams(input.search).get("ref"));
  } catch {
    return null;
  }
  if (!code) return null;
  if (refFromCookies(input.cookies)) return null;
  const host = input.hostname.toLowerCase();
  const onOurDomain = host === REF_PARENT_DOMAIN || host.endsWith(`.${REF_PARENT_DOMAIN}`);
  const parts = [`${REF_COOKIE}=${code}`, "Path=/", `Max-Age=${REF_COOKIE_DAYS * 86_400}`, "SameSite=Lax"];
  if (onOurDomain) parts.push(`Domain=${REF_PARENT_DOMAIN}`, "Secure");
  return parts.join("; ");
}

/** The ?ref= code on this URL (valid shape), whether or not it wins. */
export function refFromSearch(search: string): string | null {
  try {
    return normalizeRefCode(new URLSearchParams(search).get("ref"));
  } catch {
    return null;
  }
}
