"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { trackAdVisit } from "@/lib/adAttribution";
import { trackUtmLanding } from "@/lib/utmAttribution";
import { countPage } from "@/lib/visitCount";
import { track } from "@/lib/track";

// Mounted once in the root layout: reports an ad-click visit (utm_campaign =
// an AdVault campaign id) once per session (lib/adAttribution),
// and counts each page in our own totals (lib/visitCount). Renders nothing.
const FUNNEL_VIEWS: Record<string, "landing_view" | "signup_view" | "onboarding_view"> = {
  "/": "landing_view",
  "/start": "landing_view",
  "/signup": "signup_view",
  "/dashboard/onboarding": "onboarding_view",
};

export function AdVisitTracker() {
  const pathname = usePathname();
  useEffect(() => {
    trackAdVisit();
    trackUtmLanding();
  }, []);
  useEffect(() => {
    countPage(pathname);
    // Funnel events (lib/track, api migration 0063): one per page view of the four funnel pages.
    const view = FUNNEL_VIEWS[pathname];
    if (view) track(view);
  }, [pathname]);
  return null;
}
