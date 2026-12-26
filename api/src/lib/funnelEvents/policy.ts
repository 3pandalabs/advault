import { createHash } from "node:crypto";
import { z } from "zod";

// Funnel events, pure half (2026-12-26, migration 0063). The allow-list is the
// privacy control: only these event names, only these prop keys per event, and
// prop values are booleans, numbers or short plain tokens (no spaces, so no
// free text). Emails, names, phones, business names and place ids cannot fit.

export const MAX_BATCH = 10;
export const MAX_BODY_BYTES = 2048;
export const RETENTION_DAYS = 90;
export const EVENTS_PER_IP_PER_HOUR = 120;

type PropKind = "bool" | "token" | "path";
type Rule = { props: Record<string, PropKind>; step: "required" | "none" };

export const EVENT_RULES = {
  landing_view: { props: {}, step: "none" },
  lookup_started: { props: {}, step: "none" },
  lookup_result: { props: { found: "bool" }, step: "none" },
  lookup_continue: { props: {}, step: "none" },
  signup_view: { props: {}, step: "none" },
  signup_submitted: { props: {}, step: "none" },
  signup_error: { props: { code: "token" }, step: "none" },
  onboarding_view: { props: {}, step: "none" },
  onboarding_choice: { props: { path: "path" }, step: "none" },
  wizard_step_view: { props: {}, step: "required" },
  wizard_step_next: { props: {}, step: "required" },
  wizard_validation_blocked: { props: { field: "token" }, step: "required" },
  wizard_upload_started: { props: {}, step: "none" },
  wizard_upload_failed: { props: {}, step: "none" },
  wizard_launch_clicked: { props: {}, step: "none" },
  wizard_launch_failed: { props: { code: "token" }, step: "none" },
  wizard_launch_succeeded: { props: {}, step: "none" },
  client_error: { props: { where: "token", code: "token" }, step: "none" },
} as const satisfies Record<string, Rule>;

export type FunnelEventName = keyof typeof EVENT_RULES;
export const EVENT_NAMES = Object.keys(EVENT_RULES) as FunnelEventName[];

/** Short plain token: letters, digits and _ . : - only, so no spaces or free text. */
export const TOKEN_RE = /^[A-Za-z0-9_.:-]{1,40}$/;
const PATHS = new Set(["platform", "own_google"]);

const item = z
  .object({
    event: z.enum(EVENT_NAMES as [FunnelEventName, ...FunnelEventName[]]),
    step: z.number().int().min(1).max(4).optional(),
    props: z.record(z.string().max(30), z.union([z.string().max(40), z.number().finite(), z.boolean()])).optional(),
  })
  .strict()
  .superRefine((e, ctx) => {
    const rule: Rule = EVENT_RULES[e.event];
    const props = e.props ?? {};
    if (rule.step === "required" && e.step === undefined) ctx.addIssue({ code: "custom", message: "step_required" });
    if (rule.step === "none" && e.step !== undefined) ctx.addIssue({ code: "custom", message: "step_not_allowed" });
    for (const [k, v] of Object.entries(props)) {
      const kind = rule.props[k];
      if (!kind) {
        ctx.addIssue({ code: "custom", message: `prop_not_allowed:${k}` });
        continue;
      }
      const ok =
        kind === "bool" ? typeof v === "boolean" : kind === "path" ? typeof v === "string" && PATHS.has(v) : typeof v === "string" && TOKEN_RE.test(v);
      if (!ok) ctx.addIssue({ code: "custom", message: `prop_invalid:${k}` });
    }
  });

export const eventsBody = z
  .object({
    anonId: z.string().uuid(),
    events: z.array(item).min(1).max(MAX_BATCH),
  })
  .strict();
export type EventsBody = z.infer<typeof eventsBody>;

/** Do-Not-Track / Global Privacy Control: events are dropped, not stored. */
export function optedOut(headers: Record<string, string | string[] | undefined>): boolean {
  const on = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() === "1";
  return on(headers["sec-gpc"]) || on(headers["dnt"]);
}

export type Device = "mobile" | "desktop" | "unknown";
export type Browser = "chrome" | "safari" | "firefox" | "edge" | "samsung" | "other";

/** Coarse classes only; the raw user agent is never stored. */
export function coarseClient(ua: string | undefined): { device: Device; browser: Browser } {
  if (!ua) return { device: "unknown", browser: "other" };
  const device: Device = /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? "mobile" : "desktop";
  const browser: Browser = /SamsungBrowser/i.test(ua)
    ? "samsung"
    : /Edg(e|A|iOS)?\//i.test(ua)
      ? "edge"
      : /Firefox|FxiOS/i.test(ua)
        ? "firefox"
        : /Chrome|CriOS/i.test(ua)
          ? "chrome"
          : /Safari/i.test(ua)
            ? "safari"
            : "other";
  return { device, browser };
}

// ---- admin aggregation (pure) ----

/** Steps in funnel order, for the drop-off table. */
export const FUNNEL_ORDER: FunnelEventName[] = [
  "landing_view",
  "lookup_started",
  "lookup_result",
  "lookup_continue",
  "signup_view",
  "signup_submitted",
  "onboarding_view",
  "onboarding_choice",
  "wizard_step_view",
  "wizard_step_next",
  "wizard_launch_clicked",
  "wizard_launch_succeeded",
];

export type DropRow = { key: string; sessions: number; ofFirst: number | null; ofPrev: number | null };

/** sessions = distinct anon_id per key, in the given order; ratios null when the base is 0. */
export function dropOff(order: string[], sessions: Map<string, number>): DropRow[] {
  const first = sessions.get(order[0] ?? "") ?? 0;
  let prev: number | null = null;
  return order.map((key) => {
    const n = sessions.get(key) ?? 0;
    const row: DropRow = {
      key,
      sessions: n,
      ofFirst: first > 0 ? Math.round((n / first) * 1000) / 10 : null,
      ofPrev: prev !== null && prev > 0 ? Math.round((n / prev) * 1000) / 10 : null,
    };
    prev = n;
    return row;
  });
}

/** Opaque short label for a session or user; the raw id never leaves the API. */
export function shortHash(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 6);
}

export type TimelineEvent = { event: string; step: string | null; props: unknown; t: string };

/** "+12s" style offset from the session's first event. */
export function relativeSeconds(first: Date, at: Date): string {
  const s = Math.max(0, Math.round((at.getTime() - first.getTime()) / 1000));
  if (s < 90) return `+${s}s`;
  if (s < 5400) return `+${Math.round(s / 60)}m`;
  return `+${Math.round(s / 3600)}h`;
}
