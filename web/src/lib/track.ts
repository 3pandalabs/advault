"use client";

import { API_URL, getTokens } from "@/lib/api/browser";
import { buildBody, MAX_BATCH, optedOut, shapeItem, type TrackEventName, type TrackExtra, type TrackItem } from "@/lib/trackCore";

// First-party funnel events (2026-12-26, api migration 0063, POST /events).
// Fire-and-forget: never awaited, never throws, never blocks the UI. Sends no
// personal data: event names and a few short codes only (see trackCore.ts and
// api/src/lib/funnelEvents/policy.ts). The only identifier is a random uuid in
// localStorage (first-party, no cookie, no cross-site); if storage is
// unavailable, nothing is sent. Do-Not-Track / Global Privacy Control: nothing is sent.

const KEY = "av_anon_id";
let queue: TrackItem[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let hooked = false;

function anonId(): string | null {
  try {
    let id = window.localStorage.getItem(KEY);
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
      id = crypto.randomUUID();
      window.localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

function flush() {
  timer = null;
  if (queue.length === 0) return;
  try {
    const id = anonId();
    const batch = queue.splice(0, MAX_BATCH);
    if (!id) {
      queue = [];
      return;
    }
    const body = buildBody(id, batch);
    const url = `${API_URL}/events`;
    const access = getTokens().access;
    // sendBeacon cannot carry an Authorization header, so a signed-in visitor
    // goes by fetch (keepalive) and an anonymous one by beacon. text/plain
    // keeps both free of a CORS preflight where possible.
    if (!access && typeof navigator.sendBeacon === "function") {
      if (navigator.sendBeacon(url, new Blob([body], { type: "text/plain;charset=UTF-8" }))) {
        if (queue.length > 0) schedule();
        return;
      }
    }
    void fetch(url, {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "text/plain;charset=UTF-8", ...(access ? { authorization: `Bearer ${access}` } : {}) },
      body,
    }).catch(() => {});
    if (queue.length > 0) schedule();
  } catch {
    queue = [];
  }
}

function schedule() {
  if (timer === null) timer = setTimeout(flush, 400);
}

export function track(event: TrackEventName, extra?: TrackExtra): void {
  try {
    if (typeof window === "undefined") return;
    if (optedOut(navigator as Navigator & { globalPrivacyControl?: boolean })) return;
    if (window.location.pathname.startsWith("/dashboard/admin")) return;
    if (!anonId()) return;
    if (!hooked) {
      hooked = true;
      window.addEventListener("pagehide", flush);
      document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());
    }
    queue.push(shapeItem(event, extra));
    if (queue.length > 50) queue = queue.slice(-50);
    schedule();
  } catch {
    // never let analytics break the page
  }
}

/** Short, safe code for a caught error (ApiError.code, Error.message, or "error"). */
export function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string") return code;
  return err instanceof Error ? err.message : "error";
}
