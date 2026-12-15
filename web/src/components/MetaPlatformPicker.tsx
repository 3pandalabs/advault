"use client";

import { useEffect, useState } from "react";
import { metaAdsStatus } from "@/lib/api/browser";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";

export type AdPlatform = "youtube" | "meta" | "both";

/** True only when the API says THIS caller may use Meta ads (admin, or an internal account in internal mode). Customers: always false. */
export function useMetaAdsEnabled(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    metaAdsStatus()
      .then((s) => alive && setOn(s.enabled === true && s.allowed !== false))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return on;
}

const OPTIONS: { value: AdPlatform; label: string }[] = [
  { value: "youtube", label: "YouTube" },
  { value: "meta", label: "Facebook & Instagram" },
  { value: "both", label: "Both" },
];

/** Admin-only "Platform" choice. Renders nothing unless Meta ads are on for this admin. */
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
      <CardTitle>Platform (admin)</CardTitle>
      <CardDescription>
        Facebook and Instagram ads are created paused and paid by 3PandaLabs. You turn them on from the
        campaign page after checking them.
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
