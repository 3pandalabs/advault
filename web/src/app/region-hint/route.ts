import { INDIA_PILOT_BUILD } from "@/lib/india";

// The visitor's country as Cloudflare saw it (cf-ipcountry, which Cloudflare
// adds to every proxied request; it is the same value as request.cf.country).
// Used ONLY to suggest the India pilot to an admin in the preview: the answer
// never changes an account's region and never redirects anyone. With the build
// flag off it always answers null. No IP address is read, stored or returned.
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const raw = INDIA_PILOT_BUILD ? req.headers.get("cf-ipcountry") : null;
  const country = raw && /^[A-Za-z]{2}$/.test(raw) ? raw.toUpperCase() : null;
  return Response.json({ country }, { headers: { "Cache-Control": "no-store" } });
}
