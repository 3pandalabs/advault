import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { users } from "../../db/schema.js";
import { googleAdsCall } from "../googleAds/client.js";
import { isMccConfigured, mccAccessToken } from "../googleAds/mcc.js";
import { buildUploadBody, gclidStillUsable } from "./policy.js";

// Reports a sign-up to OUR OWN Google Ads account (the one that runs the
// "AdVault, ..." campaigns), so Google can learn which clicks become accounts.
// Cookieless: the click id travels in the sign-up request, nothing is added to
// the page. Off unless both ADS_CONVERSION_CUSTOMER_ID (digits, our own ad
// account) and ADS_CONVERSION_ACTION_ID (the "Sign up" action, type
// "Import from clicks") are set. Never throws: a failure never touches the
// sign-up; the id stays on the row for the next call to retry.

const customerId = process.env.ADS_CONVERSION_CUSTOMER_ID;
const actionId = process.env.ADS_CONVERSION_ACTION_ID;

export function adsConversionEnabled(): boolean {
  return Boolean(customerId && actionId && isMccConfigured());
}

/** Upload the sign-up conversion for this user once, then clear the click id. */
export async function reportSignupConversion(userId: string, log: (m: string) => void): Promise<void> {
  if (!adsConversionEnabled()) return;
  try {
    const [u] = await db
      .select({ gclid: users.signupGclid, at: users.signupGclidAt, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    if (!u?.gclid) return;
    const clickAt = u.at ?? u.createdAt;
    if (!gclidStillUsable(clickAt, new Date())) {
      await db.update(users).set({ signupGclid: null, signupGclidAt: null }).where(eq(users.id, userId));
      return;
    }
    const done = (status: "sent" | "rejected") =>
      db
        .update(users)
        .set({ signupGclid: null, signupGclidAt: null, signupConversionStatus: status, signupConversionAt: new Date() })
        .where(eq(users.id, userId));
    const token = await mccAccessToken();
    const res = await googleAdsCall<{ partialFailureError?: { message?: string } }>(
      `/customers/${customerId!.replace(/-/g, "")}:uploadClickConversions`,
      token,
      { method: "POST", body: buildUploadBody({ customerId: customerId!, actionId: actionId!, gclid: u.gclid, at: new Date() }) },
    );
    if (res.partialFailureError) {
      log(`ads conversion rejected: ${res.partialFailureError.message ?? "unknown"}`);
      await done("rejected");
      return;
    }
    // Sent: the id has no further use.
    await done("sent");
  } catch (err) {
    log(`ads conversion failed: ${err instanceof Error ? err.message : String(err)}`);
    // The click id stays for a retry; only the outcome is recorded.
    await db
      .update(users)
      .set({ signupConversionStatus: "failed", signupConversionAt: new Date() })
      .where(eq(users.id, userId))
      .catch(() => {});
  }
}
