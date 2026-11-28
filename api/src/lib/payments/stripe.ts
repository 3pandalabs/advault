import { createHmac, timingSafeEqual } from "node:crypto";
import type { CheckoutRequest, CheckoutSession, PaymentProvider, WebhookResult } from "./index.js";
import { isCurrency } from "../pricing/index.js";
import { internalStripeMetadata, isUndeliverableEmail } from "../testMode/policy.js";

// Stripe — the USD rail. REST + fetch for the same reason as Razorpay: one
// endpoint and one signature check.

const SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
const API = "https://api.stripe.com/v1";

// Stripe rejects a timestamp outside its tolerance to stop an attacker
// replaying a captured webhook later. Five minutes is Stripe's own default.
const TOLERANCE_SECONDS = 300;

/**
 * Appended to the shared account's `3PANDALABS` prefix so card statements
 * read `3PANDALABS* ADVAULT`. Stripe caps prefix + "* " + suffix at 22 chars
 * (so 10 here), letters/digits/spaces only. One-off payments only: Stripe
 * rejects `payment_intent_data` on subscription-mode Checkout.
 */
export const STATEMENT_DESCRIPTOR_SUFFIX = "ADVAULT";

/**
 * Checkout line items as Stripe form fields. One line for the whole amount,
 * or the caller's breakdown (new ad + "Offer on your website") when it sums
 * to the amount; a breakdown that doesn't is ignored rather than trusted.
 */
export function stripeLineItems(req: CheckoutRequest): Record<string, string> {
  const fallbackName = req.purpose === "topup" ? "AdVault ad balance top-up" : "AdVault campaign fee";
  const lines =
    req.lineItems && req.lineItems.length > 0 && req.lineItems.reduce((n, l) => n + l.amountMinor, 0) === req.amountMinor
      ? req.lineItems
      : [{ amountMinor: req.amountMinor, name: fallbackName }];
  const out: Record<string, string> = {};
  lines.forEach((l, i) => {
    out[`line_items[${i}][quantity]`] = "1";
    out[`line_items[${i}][price_data][currency]`] = req.currency.toLowerCase();
    out[`line_items[${i}][price_data][unit_amount]`] = String(l.amountMinor);
    out[`line_items[${i}][price_data][product_data][name]`] = l.name;
  });
  return out;
}

/**
 * The bare Stripe-Signature check, for events no provider handler parses
 * (refunds and disputes for the referral program, routes/stripeWebhook.ts).
 * Same rules as verifyWebhook below: any v1 match, 5-minute tolerance.
 */
export function stripeSignatureValid(rawBody: string, header: string | undefined, secret = WEBHOOK_SECRET, nowSeconds = Date.now() / 1000): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",");
  const ts = parts.find((p) => p.startsWith("t="))?.slice(2);
  if (!ts || !Number.isFinite(Number(ts)) || Math.abs(nowSeconds - Number(ts)) > TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex"));
  return parts
    .filter((p) => p.startsWith("v1="))
    .some((p) => {
      const a = Buffer.from(p.slice(3));
      return a.length === expected.length && timingSafeEqual(a, expected);
    });
}

export const stripe: PaymentProvider = {
  name: "stripe",

  isConfigured() {
    return Boolean(SECRET_KEY && WEBHOOK_SECRET);
  },

  async createCheckout(req: CheckoutRequest): Promise<CheckoutSession> {
    // Stripe's API is form-encoded, not JSON.
    const body = new URLSearchParams({
      mode: "payment",
      success_url: `${req.returnUrl}?status=success`,
      cancel_url: `${req.returnUrl}?status=cancelled`,
      // A test customer's *.invalid address (0030) is left off; Stripe asks for one.
      ...(isUndeliverableEmail(req.userEmail) ? {} : { customer_email: req.userEmail }),
      ...stripeLineItems(req),
      "payment_intent_data[statement_descriptor_suffix]": STATEMENT_DESCRIPTOR_SUFFIX,
      // Round-trips to the webhook. Same reasoning as Razorpay's notes: this is
      // the only reliable link back to our payments row.
      "metadata[payment_id]": req.paymentId,
      "metadata[purpose]": req.purpose,
      // The Stripe account is shared by every 3PandaLabs app; see stripeRouting.ts.
      "metadata[app]": "advault",
      // Admin "Test as customer": a $0.50 test charge, not revenue.
      ...(req.testMode ? { "metadata[test_mode]": "1" } : {}),
      // 3PandaLabs' own account (0032): a real full-price charge, but the org
      // paying itself. On the session and the payment intent (the charge).
      ...internalStripeMetadata(req),
      ...internalStripeMetadata(req, "payment_intent_data[metadata]"),
    });

    const res = await fetch(`${API}/checkout/sessions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${SECRET_KEY}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    });

    if (!res.ok) {
      throw new Error(`Stripe session failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    }

    const session = (await res.json()) as { id: string; url: string };
    return { redirectUrl: session.url, clientPayload: {}, providerRef: session.id };
  },

  verifyWebhook(rawBody, headers): WebhookResult | null {
    const header = headers["stripe-signature"];
    if (!header || !WEBHOOK_SECRET) return null;

    // Header is `t=<ts>,v1=<sig>,v1=<sig>…` — multiple v1 values appear during
    // a secret rotation, and any one matching is valid.
    const parts = Object.fromEntries(
      header.split(",").map((p) => {
        const i = p.indexOf("=");
        return [p.slice(0, i), p.slice(i + 1)];
      }),
    ) as Record<string, string>;
    const timestamp = parts.t;
    if (!timestamp) return null;

    // Reject stale events before doing crypto — a valid signature on a
    // week-old event is still a replay.
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return null;

    const signed = `${timestamp}.${rawBody}`;
    const expected = createHmac("sha256", WEBHOOK_SECRET).update(signed).digest("hex");
    const candidates = header
      .split(",")
      .filter((p) => p.startsWith("v1="))
      .map((p) => p.slice(3));

    const ok = candidates.some((c) => {
      const a = Buffer.from(c);
      const b = Buffer.from(expected);
      return a.length === b.length && timingSafeEqual(a, b);
    });
    if (!ok) return null;

    let event: { type?: string; data?: { object?: Record<string, unknown> } };
    try {
      event = JSON.parse(rawBody);
    } catch {
      return null;
    }

    const obj = event.data?.object;
    if (!obj) return null;

    const metadata = (obj.metadata ?? {}) as Record<string, string>;
    const paymentId = metadata.payment_id;
    const currency = String(obj.currency ?? "").toUpperCase();
    if (!paymentId || !isCurrency(currency)) return null;

    const status =
      event.type === "checkout.session.completed"
        ? "paid"
        : event.type === "checkout.session.expired"
          ? "cancelled"
          : "failed";

    return {
      paymentId,
      providerRef: String(obj.id),
      amountMinor: Number(obj.amount_total ?? 0),
      currency,
      status,
      raw: event,
    };
  },
};
