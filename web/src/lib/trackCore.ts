// Pure half of lib/track.ts (2026-12-26, api migration 0063, POST /events):
// event names, prop shaping and batching. No imports, so `node --test` can load it.
// The API enforces the same allow-list; this copy only keeps the client from
// sending what would be rejected, and from ever sending free text.

export type TrackEventName =
  | "landing_view"
  | "lookup_started"
  | "lookup_result"
  | "lookup_continue"
  | "signup_view"
  | "signup_submitted"
  | "signup_error"
  | "onboarding_view"
  | "onboarding_choice"
  | "wizard_step_view"
  | "wizard_step_next"
  | "wizard_validation_blocked"
  | "wizard_upload_started"
  | "wizard_upload_failed"
  | "wizard_launch_clicked"
  | "wizard_launch_failed"
  | "wizard_launch_succeeded"
  | "client_error";

export type TrackExtra = { step?: number; props?: Record<string, string | number | boolean> };
export type TrackItem = { event: TrackEventName; step?: number; props?: Record<string, string | number | boolean> };

export const MAX_BATCH = 10;
const TOKEN_RE = /^[A-Za-z0-9_.:-]{1,40}$/;

/** A short plain token, or "other". Never passes through spaces, emails or long text. */
export function safeToken(v: unknown): string {
  if (typeof v !== "string") return "other";
  const t = v.trim().replace(/[^A-Za-z0-9_.:-]+/g, "_").slice(0, 40);
  return TOKEN_RE.test(t) ? t : "other";
}

/** Keeps only booleans, finite numbers and safe tokens; everything else is dropped. */
export function shapeProps(props: TrackExtra["props"]): TrackItem["props"] {
  if (!props) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "string") out[k] = k === "path" ? v : safeToken(v);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function shapeItem(event: TrackEventName, extra?: TrackExtra): TrackItem {
  const item: TrackItem = { event };
  if (extra?.step !== undefined && Number.isInteger(extra.step) && extra.step >= 1 && extra.step <= 4) item.step = extra.step;
  const props = shapeProps(extra?.props);
  if (props) item.props = props;
  return item;
}

export function buildBody(anonId: string, items: TrackItem[]): string {
  return JSON.stringify({ anonId, events: items.slice(0, MAX_BATCH) });
}

/** Do-Not-Track / Global Privacy Control: send nothing. */
export function optedOut(nav: { doNotTrack?: string | null; globalPrivacyControl?: boolean } | undefined): boolean {
  return !!nav && (nav.doNotTrack === "1" || nav.globalPrivacyControl === true);
}
