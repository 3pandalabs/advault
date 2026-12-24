"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

const KEY = "av-nudge-first-ad-dismissed";

// In-app nudge (ambassador program, 2026-12-23): a campaign was started but no
// ad has gone live yet. Shown only inside the dashboard; there are NO email
// nudges (US marketing email needs a postal address and an unsubscribe). It
// offers nothing but the next step: no reward, discount or credit. Dismissal is
// remembered in this browser only.
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};
function dismissed(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function FirstAdNudge({ campaignId }: { campaignId: string }) {
  // Hidden on the server and while hydrating (no mismatch), then the real answer.
  const show = useSyncExternalStore(subscribe, () => !dismissed(), () => false);
  if (!show) return null;
  return (
    <div role="note" className="mb-6 flex items-start justify-between gap-3 rounded-lg border border-sky-400/20 bg-sky-400/[0.06] px-4 py-3 text-sm text-zinc-200">
      <p>
        Your ad is almost ready. Finish your campaign and launch it.{" "}
        <Link href={`/dashboard/campaigns/${campaignId}`} className="font-semibold text-sky-300 underline underline-offset-4">
          Continue
        </Link>
      </p>
      <button
        type="button"
        aria-label="Dismiss"
        className="min-h-11 min-w-11 shrink-0 text-zinc-400 hover:text-zinc-200"
        onClick={() => {
          try {
            localStorage.setItem(KEY, "1");
          } catch {
            // storage blocked: it just comes back next visit
          }
          listeners.forEach((l) => l());
        }}
      >
        ×
      </button>
    </div>
  );
}
