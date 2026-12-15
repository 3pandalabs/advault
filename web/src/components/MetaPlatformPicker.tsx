"use client";

import { useEffect, useState } from "react";
import { metaAdsStatus } from "@/lib/api/browser";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";

export type AdPlatform = "youtube" | "meta" | "both";

/**
 * What the API says THIS caller may do with Meta ads: enabled for an admin, or
 * an internal account in internal mode; admin = may validate / create / go live
 * (everyone else sends for approval). Ordinary customers: always disabled.
 */
export function useMetaAdsAccess(): { enabled: boolean; admin: boolean } {
  const [a, setA] = useState({ enabled: false, admin: false });
  useEffect(() => {
    let alive = true;
    metaAdsStatus()
      .then((s) => alive && setA({ enabled: s.enabled === true && s.allowed !== false, admin: s.admin === true }))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return a;
}

export function useMetaAdsEnabled(): boolean {
  return useMetaAdsAccess().enabled;
}

const OPTIONS: { value: AdPlatform; label: string }[] = [
  { value: "youtube", label: "YouTube" },
  { value: "meta", label: "Facebook & Instagram" },
  { value: "both", label: "Both" },
];

/** "Platform" choice. Renders nothing unless Meta ads are on for this admin or internal account. */
export function MetaPlatformPicker({
  value,
  onChange,
}: {
  value: AdPlatform;
  onChange: (v: AdPlatform) => void;
}) {
  const enabled = useMetaAdsEnabled();
  if (!enabled) return null;
  return (
    <Card className="mb-4">
      <CardTitle>Platform</CardTitle>
      <CardDescription>
        Facebook &amp; Instagram ads run from AdVault&apos;s own Page and Instagram account, with your business
        name in the video and text. You don&apos;t connect an ad account and no balance is needed for our own
        products. Send the ad for approval from the campaign page.
      </CardDescription>
      <div className="mt-3 flex flex-wrap gap-2">
        {OPTIONS.map((o) => (
          <label
            key={o.value}
            className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${value === o.value ? "border-amber-400/70 bg-amber-400/5 text-zinc-100" : "border-white/15 text-zinc-300 hover:border-white/25"}`}
          >
            <input
              type="radio"
              name="adPlatform"
              className="sr-only"
              checked={value === o.value}
              onChange={() => onChange(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
    </Card>
  );
}
