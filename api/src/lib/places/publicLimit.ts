// Limits for the public (no sign-in) business lookup on the landing page.
// Every call to Google costs money, and anyone on the internet can reach this,
// so two caps: a small per-IP hourly limit, and one global daily ceiling that
// bounds the worst-case spend whatever the traffic. Held in memory only (the IP
// is a Map key for at most an hour; never stored or logged).

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
export const PUBLIC_PLACES_CALLS_PER_IP_PER_HOUR = 12;
export const PUBLIC_PLACES_CALLS_PER_DAY = 400;
const MAX_TRACKED_IPS = 10_000;

export function createPublicPlacesLimiter(perIp = PUBLIC_PLACES_CALLS_PER_IP_PER_HOUR, perDay = PUBLIC_PLACES_CALLS_PER_DAY) {
  const byIp = new Map<string, number[]>();
  let dayStart = 0;
  let dayCount = 0;

  return function allow(ip: string, now = Date.now()): "ok" | "ip_limited" | "day_limited" {
    if (now - dayStart >= DAY) {
      dayStart = now;
      dayCount = 0;
    }
    if (byIp.size > MAX_TRACKED_IPS) {
      for (const [k, v] of byIp) if (!v.some((t) => t > now - HOUR)) byIp.delete(k);
      if (byIp.size > MAX_TRACKED_IPS) byIp.clear();
    }
    const list = (byIp.get(ip) ?? []).filter((t) => t > now - HOUR);
    if (list.length >= perIp) {
      byIp.set(ip, list);
      return "ip_limited";
    }
    if (dayCount >= perDay) return "day_limited";
    list.push(now);
    byIp.set(ip, list);
    dayCount++;
    return "ok";
  };
}

/** What the public preview may show: no phone, hours or website (those stay behind sign-in). */
export type PublicPlacePreview = {
  placeId: string;
  name: string;
  address: string;
  city: string | null;
  primaryType: string | null;
  rating: number | null;
  ratingCount: number | null;
};

export function toPublicPreview(d: {
  placeId: string;
  name: string;
  address: string;
  city: string | null;
  primaryType: string | null;
  rating: number | null;
  ratingCount: number | null;
}): PublicPlacePreview {
  return {
    placeId: d.placeId,
    name: d.name,
    address: d.address,
    city: d.city,
    primaryType: d.primaryType,
    rating: d.rating,
    ratingCount: d.ratingCount,
  };
}
