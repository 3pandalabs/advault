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
