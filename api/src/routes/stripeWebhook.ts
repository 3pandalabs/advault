import type { FastifyInstance } from "fastify";
import { db } from "../db/index.js";
import { routeStripeEvent } from "../lib/payments/stripeRouting.js";
import { stripeSignatureValid } from "../lib/payments/stripe.js";
import { applyStripeReversal } from "../lib/referrals/index.js";
import { applyReversal as applyAmbassadorReversal } from "../lib/ambassador/index.js";
import { stripeReversalOf } from "../lib/referrals/stripeEvent.js";

// AdVault's single Stripe webhook endpoint. See lib/payments/stripeRouting.ts.
// It re-dispatches the untouched raw body and Stripe-Signature header to the
// existing handler, which verifies the signature exactly as if Stripe had
// called it directly; nothing here acts on an unverified event.
//
// Referral program (2026-11-28, lib/referrals): refunds and disputes
// (charge.refunded, charge.dispute.created / funds_withdrawn) are handled
// HERE, signature-checked, before the app routing, because a charge object
// carries no app tag and a SiteVault payment's commission lives in this
// database too. They only ever touch referral_commissions, matched on the
// payment's Stripe ids; everything else answers 200. The endpoint must be
// subscribed to those event types in Stripe (infra/stripe-setup.md).
const TARGETS = {
  payments: "/webhooks/payments/stripe",
  purchases: "/webhooks/purchases/stripe",
  subscriptions: "/webhooks/subscriptions/stripe",
} as const;

export async function stripeWebhookRoutes(app: FastifyInstance) {
  app.post("/webhooks/stripe", { config: { rawBody: true } }, async (req, reply) => {
    const raw = (req as { rawBody?: string }).rawBody;
    if (!raw) return reply.code(400).send({ error: "missing_raw_body" });

    let event: Parameters<typeof routeStripeEvent>[0];
    try {
      event = JSON.parse(raw);
    } catch {
      return reply.code(400).send({ error: "invalid_json" });
    }

    const reversal = stripeReversalOf(event);
    if (reversal) {
      if (!stripeSignatureValid(raw, req.headers["stripe-signature"] as string | undefined)) {
        req.log.warn("rejected an unverified refund/dispute webhook");
        return reply.code(400).send({ error: "invalid_signature" });
      }
      const r = await applyStripeReversal(db, reversal);
      // Ambassador program (lib/ambassador): a refund or dispute marks the matching payment, so it stops counting.
      await applyAmbassadorReversal(db, {
        kind: reversal.kind,
        stripeRefs: reversal.stripeRefs,
        amountRefundedMinor: reversal.kind === "refund" ? reversal.amountRefundedMinor : undefined,
      }).catch((err) => req.log.warn({ err }, "ambassador reversal failed"));
      return reply.code(200).send({ ok: true, referralCommissionsChanged: r.changed });
    }

    const route = routeStripeEvent(event);
    if (route === "ignore") return reply.code(200).send({ ok: true, ignored: true });

    const res = await app.inject({
      method: "POST",
      url: TARGETS[route],
      payload: raw,
      headers: {
        "content-type": "application/json",
        "stripe-signature": String(req.headers["stripe-signature"] ?? ""),
      },
    });
    return reply.code(res.statusCode).header("content-type", "application/json").send(res.body);
  });
}
