// Pure rules for reporting a sign-up back to Google Ads (2026-12-05).

/** Google click ids are URL-safe base64-ish, 20 to 200 characters. Anything else is dropped. */
export function validGclid(v: unknown): string | null {
  return typeof v === "string" && /^[A-Za-z0-9_-]{20,200}$/.test(v) ? v : null;
}

/** "yyyy-mm-dd hh:mm:ss+00:00", the format uploadClickConversions wants. */
export function conversionDateTime(d: Date): string {
  return d.toISOString().slice(0, 19).replace("T", " ") + "+00:00";
}

/** Google only matches a click within 90 days; older ones are not worth sending. */
export const GCLID_WINDOW_DAYS = 90;
export function gclidStillUsable(clickAt: Date, now: Date): boolean {
  return now.getTime() - clickAt.getTime() <= GCLID_WINDOW_DAYS * 86_400_000;
}

/** The uploadClickConversions request body for ONE sign-up. */
export function buildUploadBody(opts: { customerId: string; actionId: string; gclid: string; at: Date }) {
  const customer = opts.customerId.replace(/-/g, "");
  return {
    conversions: [
      {
        gclid: opts.gclid,
        conversionAction: `customers/${customer}/conversionActions/${opts.actionId}`,
        conversionDateTime: conversionDateTime(opts.at),
      },
    ],
    partialFailure: true,
    validateOnly: false,
  };
}

export type ServingState = "serving" | "stalled" | "no_clicks_yet" | "not_live";

/**
 * Is a campaign's ad actually getting clicks? `lastClickDate` is the newest
 * report date (yyyy-mm-dd) with clicks, `today` the same format. Google's
 * numbers lag, so only a gap of 2 or more full days counts as stalled.
 */
export function servingState(status: string, lastClickDate: string | null, today: string): ServingState {
  if (status !== "live") return "not_live";
  if (!lastClickDate) return "no_clicks_yet";
  const gap = Math.round((Date.parse(today) - Date.parse(lastClickDate)) / 86_400_000);
  return gap >= 2 ? "stalled" : "serving";
}
