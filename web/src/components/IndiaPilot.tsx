"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getIndiaPilotStatus, getTokens } from "@/lib/api/browser";
import {
  HREFLANG,
  INDIA_PILOT_BUILD,
  counterpartPath,
  readRegionChoice,
  shouldSuggestIndia,
  writeRegionChoice,
  type RegionChoice,
} from "@/lib/india";

// India pilot, step 1: every piece here is ADMIN-ONLY and inert otherwise.
//   - Build flag off (default): nothing runs, no request is made, no cookie is set.
//   - Flag on, but logged out / customer / Googlebot: the API says enabled:false,
//     so nothing renders and nothing is written.
// See web/src/lib/india.ts and api/src/lib/india.

export type IndiaAccess = { ready: boolean; enabled: boolean; region: "US" | "IN" };

const OFF: IndiaAccess = { ready: true, enabled: false, region: "US" };

export function useIndiaAccess(): IndiaAccess {
  const [a, setA] = useState<IndiaAccess>(INDIA_PILOT_BUILD ? { ready: false, enabled: false, region: "US" } : OFF);
  useEffect(() => {
    if (!INDIA_PILOT_BUILD) return;
    let alive = true;
    // No token = not an admin: no request, nothing to show.
    if (!getTokens().access) {
      queueMicrotask(() => alive && setA(OFF));
      return () => {
        alive = false;
      };
    }
    getIndiaPilotStatus()
      .then((s) => alive && setA({ ready: true, enabled: s.enabled === true, region: s.region }))
      .catch(() => alive && setA(OFF));
    return () => {
      alive = false;
    };
  }, []);
  return a;
}

/** Wraps /in/* pages: anyone but an admin (or an admin's test customer) is sent to the US site. */
export function IndiaGate({ children }: { children: React.ReactNode }) {
  const access = useIndiaAccess();
  const router = useRouter();
  const blocked = access.ready && !access.enabled;
  useEffect(() => {
    if (blocked) router.replace("/");
  }, [blocked, router]);
  if (!access.ready || blocked) return null;
  return (
    <>
      <p className="border-b border-amber-400/30 bg-amber-400/10 px-6 py-2 text-center text-xs text-amber-200">
        Admin preview of the India pilot. Customers cannot see these pages.
      </p>
      {children}
    </>
  );
}

/** hreflang for / and /in/. Admin preview only (client-injected: for a real launch render it on the server). */
export function IndiaHreflang() {
  const { enabled } = useIndiaAccess();
  useEffect(() => {
    if (!enabled) return;
    const links = HREFLANG.map((h) => {
      const l = document.createElement("link");
      l.rel = "alternate";
      l.hreflang = h.hreflang;
      l.href = h.href;
      l.dataset.indiaPilot = "1";
      document.head.appendChild(l);
      return l;
    });
    return () => links.forEach((l) => l.remove());
  }, [enabled]);
  return null;
}

/** The country Cloudflare saw for this visit ("?cc=IN" lets an admin preview the banner). */
async function detectCountry(): Promise<string | null> {
  const forced = new URLSearchParams(window.location.search).get("cc");
  if (forced && /^[A-Za-z]{2}$/.test(forced)) return forced.toUpperCase();
  try {
    const r = await fetch("/region-hint", { cache: "no-store" });
    const j = (await r.json()) as { country: string | null };
    return j.country;
  } catch {
    return null;
  }
}

/** Suggestion only, never an automatic redirect. The choice (either way) is remembered in a cookie. */
export function IndiaRegionBanner() {
  const { enabled } = useIndiaAccess();
  const pathname = usePathname() ?? "/";
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    detectCountry().then((country) => {
      if (alive) setShow(shouldSuggestIndia({ country, choice: readRegionChoice(), pathname }));
    });
    return () => {
      alive = false;
    };
  }, [enabled, pathname]);
  if (!enabled || !show) return null;
  const choose = (c: RegionChoice) => {
    writeRegionChoice(c);
    setShow(false);
  };
  return (
    <div role="region" aria-label="Region suggestion" className="border-b border-sky-400/30 bg-sky-400/10 px-6 py-2 text-center text-sm text-sky-100">
      It looks like you are in India. See AdVault India (free pilot)?{" "}
      <Link href="/in/" onClick={() => choose("IN")} className="font-medium underline">
        Go to /in/
      </Link>{" "}
      <button type="button" onClick={() => choose("US")} className="ml-2 text-sky-200 underline">
        Stay on the US site
      </button>
    </div>
  );
}

/** US / India switch for the footer. Admin preview only. */
export function IndiaRegionToggle() {
  const { enabled } = useIndiaAccess();
  const pathname = usePathname() ?? "/";
  if (!enabled) return null;
  const current: RegionChoice = pathname === "/in" || pathname.startsWith("/in/") ? "IN" : "US";
  const item = (c: RegionChoice, label: string) =>
    c === current ? (
      <span aria-current="true" className="font-medium text-zinc-200">
        {label}
      </span>
    ) : (
      <Link href={counterpartPath(pathname, c)} onClick={() => writeRegionChoice(c)} className="text-zinc-400 hover:text-zinc-200">
        {label}
      </Link>
    );
  return (
    <span className="flex items-center gap-2 text-sm" aria-label="Region">
      {item("US", "United States")}
      <span className="text-zinc-600">/</span>
      {item("IN", "India")}
    </span>
  );
}
