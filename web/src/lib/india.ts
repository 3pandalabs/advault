// India pilot, step 1: ADMIN-ONLY preview (web side). Mirrors api/src/lib/india.
//
// NEXT_PUBLIC_INDIA_PILOT_MODE=off|admin is baked in at BUILD time and only
// decides whether this code does anything at all: "off" (default) means no
// network call, no cookie, no banner, no toggle, no hreflang, and /in/ shows
// the normal not-found page: the web app is byte-for-byte the US site. The API's
// INDIA_PILOT_MODE + the caller's role in the database are the real gate
// (GET /india-pilot/status): a build with "admin" still shows nothing to a
// customer, a logged-out visitor or Googlebot.

export const INDIA_PILOT_BUILD = (process.env.NEXT_PUBLIC_INDIA_PILOT_MODE ?? "").trim().toLowerCase() === "admin";

/** Mirrors api lib/india/env (DEFAULT_INDIA_MIN_DAILY_BUDGET_INR). The API enforces; this is for the form. */
export const INDIA_MIN_DAILY_BUDGET_INR = 150;
export const INDIA_MAX_DAILY_BUDGET_INR = 5000;
const DAYS_PER_MONTH = 30.4;

export type RegionChoice = "US" | "IN";
export const REGION_COOKIE = "av_region";
export const SITE_URL = "https://advault.3pandalabs.com";

export const inr = (rupees: number) => `Rs ${rupees.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function monthlyEquivalentInr(dailyInr: number): number {
  return Math.round(dailyInr * DAYS_PER_MONTH);
}

/** "150" -> 15000 paise; null when not a positive amount. */
export function parseRupeesToPaise(input: string): number | null {
  const v = Number(input.replace(/[^0-9.]/g, ""));
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null;
}

/** Reads the remembered choice from a cookie header string. */
export function parseRegionCookie(cookie: string): RegionChoice | null {
  const m = /(?:^|;\s*)av_region=(US|IN)\b/.exec(cookie);
  return m ? (m[1] as RegionChoice) : null;
}

export function readRegionChoice(): RegionChoice | null {
  return typeof document === "undefined" ? null : parseRegionCookie(document.cookie);
}

/** One year, first-party, no personal data: only "US" or "IN". Only ever called once access is confirmed. */
export function writeRegionChoice(choice: RegionChoice) {
  document.cookie = `${REGION_COOKIE}=${choice}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

/** Should the suggestion banner show? Never when a choice exists, never when already there. */
export function shouldSuggestIndia(args: { country: string | null; choice: RegionChoice | null; pathname: string }): boolean {
  if (args.choice) return false;
  if (args.pathname === "/in" || args.pathname.startsWith("/in/")) return false;
  return args.country === "IN";
}

/** The path on the OTHER region's site: "/" <-> "/in/". Only the landing and legal pages exist in both. */
export function counterpartPath(pathname: string, to: RegionChoice): string {
  const stripped = pathname.replace(/^\/in(?=\/|$)/, "") || "/";
  if (to === "US") return stripped;
  return stripped === "/" ? "/in/" : `/in${stripped}`;
}

export const HREFLANG = [
  { hreflang: "en-US", href: `${SITE_URL}/` },
  { hreflang: "en-IN", href: `${SITE_URL}/in/` },
  { hreflang: "x-default", href: `${SITE_URL}/` },
] as const;
