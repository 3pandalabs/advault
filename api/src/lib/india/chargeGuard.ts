import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { users } from "../../db/schema.js";
import { IndiaNoChargeError, advaultMayCharge } from "./policy.js";

/**
 * The hard stop in front of EVERY AdVault charge path (checkout for a top-up,
 * plan, new ad, cinematic ad, website fee, offer swap). Throws for an IN
 * account, so no provider (Stripe, Razorpay, Paddle, manual) is ever reached.
 * Called before providerFor() / subscriptionProviderFor(); chargeGuard.test.ts
 * fails if a file that calls either forgets to import this.
 */
export async function assertAdvaultMayCharge(userId: string): Promise<void> {
  const [u] = await db.select({ region: users.region }).from(users).where(eq(users.id, userId)).limit(1);
  if (u && !advaultMayCharge(u.region)) throw new IndiaNoChargeError();
}

/** The 403 body routes send for IndiaNoChargeError. */
export function indiaNoChargeBody() {
  return { error: "india_pilot_no_charge", message: new IndiaNoChargeError().message };
}
