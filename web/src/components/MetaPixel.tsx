"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { loadPixel, trackPageView } from "@/lib/metaPixel";

// Mounted once in the root layout. Renders nothing; with NEXT_PUBLIC_META_PIXEL_ID
// unset (the default) loadPixel returns false and nothing happens. See lib/metaPixel.
export function MetaPixel() {
  const pathname = usePathname();
  useEffect(() => {
    if (loadPixel(pathname)) trackPageView();
  }, [pathname]);
  return null;
}
