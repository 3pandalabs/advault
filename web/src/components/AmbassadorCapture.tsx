"use client";

import { useEffect } from "react";
import { captureAmbassador } from "@/lib/ambassador";

// Mounted once in the root layout: remembers ?ref=CODE from a helper's link
// (lib/ambassador.ts). Renders nothing; never breaks a page.
export function AmbassadorCapture() {
  useEffect(captureAmbassador, []);
  return null;
}
