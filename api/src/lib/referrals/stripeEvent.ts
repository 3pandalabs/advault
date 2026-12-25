// What a commission needs from a verified Stripe event (pure). The webhook
// handlers pass the event they already verified; nothing here trusts an
// unverified body.
import { stripeRefsOf } from "./policy.js";

type Ev = { id?: unknown; data?: { object?: Record<string, unknown> } };

export function stripeEventFacts(raw: unknown): { stripeEventId: string; stripeRefs: string[]; testMode: boolean } {
  const ev = (raw && typeof raw === "object" ? raw : {}) as Ev;
  const obj = ev.data?.object ?? {};
  const meta = {
    ...((obj.metadata as Record<string, string> | undefined) ?? {}),
    ...(((obj.parent as { subscription_details?: { metadata?: Record<string, string> } } | undefined)?.subscription_details
      ?.metadata) ?? {}),
    ...(((obj.subscription_details as { metadata?: Record<string, string> } | undefined)?.metadata) ?? {}),
  };
  return {
    stripeEventId: typeof ev.id === "string" ? ev.id : "",
    stripeRefs: stripeRefsOf(obj),
    testMode: meta.test_mode === "1",
  };
}

/** True for the invoice of a later subscription period (billing_reason subscription_cycle). */
export function isRenewalInvoice(raw: unknown): boolean {
  const ev = (raw && typeof raw === "object" ? raw : {}) as Ev;
  return (ev.data?.object as { billing_reason?: unknown } | undefined)?.billing_reason === "subscription_cycle";
}

/** A refund or dispute event, or null for anything else. */
export function stripeReversalOf(raw: unknown):
  | { kind: "refund"; stripeRefs: string[]; amountRefundedMinor: number }
  | { kind: "dispute"; stripeRefs: string[] }
  | null {
  const ev = (raw && typeof raw === "object" ? raw : {}) as Ev & { type?: unknown };
  const obj = ev.data?.object ?? {};
  if (ev.type === "charge.refunded") {
    return { kind: "refund", stripeRefs: stripeRefsOf(obj), amountRefundedMinor: Number(obj.amount_refunded ?? 0) };
  }
  if (ev.type === "charge.dispute.created" || ev.type === "charge.dispute.funds_withdrawn") {
    return { kind: "dispute", stripeRefs: stripeRefsOf(obj) };
  }
  return null;
}
