"use client";

// Meta Pixel hook (2026-12-15). OFF unless NEXT_PUBLIC_META_PIXEL_ID is set at
// build time: unset = no script, no network call, every function here is a no-op.
//
// Consent: the site has no consent banner. Until one exists the pixel
//   - loads only on the public marketing pages (MARKETING_PATHS), never on the
//     dashboard, admin, login, OAuth or report pages,
//   - does not load when the browser sends Do Not Track or Global Privacy Control,
//   - sends only the page URL (utm tags, ?ref= code), the event name and Meta's own
//     cookies (_fbp/_fbc). No email, phone, name or any user data is passed: the
//     events carry no parameters, and automatic configuration (button/form-field
//     scraping, automatic advanced matching) is switched off in code.
// A consent banner decision is still needed for EU/UK/CA visitors; see the PR.
// Change this together with the privacy page (src/app/privacy/page.tsx).

const RAW_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;
const PIXEL_ID = RAW_ID && /^\d{8,20}$/.test(RAW_ID.trim()) ? RAW_ID.trim() : null;

/** Public marketing pages only (exact paths). /signup is included so the sign-up event can fire. */
export const MARKETING_PATHS = [
  "/", "/start", "/faq", "/contact", "/signup", "/terms", "/privacy", "/content-policy", "/referral-terms",
] as const;

export function isMarketingPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return (MARKETING_PATHS as readonly string[]).includes(p);
}

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue?: unknown[]; loaded?: boolean; version?: string; push?: unknown; disablePushState?: boolean };
type W = Window & { fbq?: Fbq; _fbq?: Fbq };

export function pixelEnabled(): boolean {
  return PIXEL_ID !== null;
}

/** Do Not Track or Global Privacy Control sent by this browser. */
export function privacySignalSet(): boolean {
  if (typeof navigator === "undefined") return false;
  const n = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const w = window as Window & { doNotTrack?: string };
  return n.globalPrivacyControl === true || n.doNotTrack === "1" || w.doNotTrack === "1" || n.msDoNotTrack === "1";
}

let loaded = false;

/** Loads the pixel once, if allowed here. Returns whether it is ready to track. */
export function loadPixel(pathname: string | null | undefined): boolean {
  if (!PIXEL_ID || typeof window === "undefined") return false;
  if (!isMarketingPath(pathname) || privacySignalSet()) return false;
  const w = window as W;
  if (loaded) return true;
  loaded = true;
  // Meta's standard loader stub, kept minimal.
  const f: Fbq = function (...args: unknown[]) {
    if (f.callMethod) f.callMethod(...args);
    else (f.queue as unknown[]).push(args);
  } as Fbq;
  f.push = f;
  f.loaded = true;
  f.version = "2.0";
  f.queue = [];
  f.disablePushState = true; // we send PageView ourselves, on marketing paths only
  w.fbq = f;
  w._fbq = f;
  w.fbq("set", "autoConfig", false, PIXEL_ID);
  w.fbq("init", PIXEL_ID);
  const s = document.createElement("script");
  s.async = true;
  s.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(s);
  return true;
}

function track(event: string): void {
  try {
    const w = window as W;
    if (loaded && w.fbq && isMarketingPath(window.location.pathname)) w.fbq("track", event);
  } catch {
    // tracking must never break a page
  }
}

export const trackPageView = () => track("PageView");
/** After a successful sign-up. Call BEFORE navigating away from /signup. No parameters, no PII. */
export const trackCompleteRegistration = () => track("CompleteRegistration");
