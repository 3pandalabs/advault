// India geo-targeting for the pilot: PIN codes and cities -> Google geo target
// constants. PURE + injected resolver: no live Google call anywhere in this
// file or its tests (spend rule). The real resolver is resolveZipCriteria
// (lib/googleAds/campaigns.ts, countryCode "IN"); tests use fixtures.
//
// What Google Ads supports (research 2026-12-16, see docs/india-pilot.md):
// "Postal Code" is a location target type, and Google support material names
// India among the countries with postal-code targeting. It is NOT promised for
// every PIN (small or privacy-thresholded ones can be untargetable). So the
// plan is layered: PIN -> geoTargetConstant if Google resolves it; else the
// city named by the advertiser; else a radius around the city centre. The
// REAL ids must come from GeoTargetConstantService.SuggestGeoTargetConstants
// (country IN) at launch: nothing here hardcodes a numeric id as fact.

/** An Indian PIN: 6 digits, first digit 1-9 (the 1st digit is the postal zone). */
export const PIN_RE = /^[1-9]\d{5}$/;

export function normalizePin(input: string): string | null {
  const s = input.replace(/\s+/g, "");
  return PIN_RE.test(s) ? s : null;
}

export type IndiaCity = { key: string; name: string; state: string; lat: number; lng: number };

/** Metro centres for the radius fallback and the city picker. Approximate, public coordinates. */
export const INDIA_CITIES: readonly IndiaCity[] = [
  { key: "hyderabad", name: "Hyderabad", state: "Telangana", lat: 17.385, lng: 78.4867 },
  { key: "mumbai", name: "Mumbai", state: "Maharashtra", lat: 19.076, lng: 72.8777 },
  { key: "delhi", name: "Delhi", state: "Delhi", lat: 28.6139, lng: 77.209 },
  { key: "bengaluru", name: "Bengaluru", state: "Karnataka", lat: 12.9716, lng: 77.5946 },
  { key: "chennai", name: "Chennai", state: "Tamil Nadu", lat: 13.0827, lng: 80.2707 },
  { key: "kolkata", name: "Kolkata", state: "West Bengal", lat: 22.5726, lng: 88.3639 },
  { key: "pune", name: "Pune", state: "Maharashtra", lat: 18.5204, lng: 73.8567 },
  { key: "visakhapatnam", name: "Visakhapatnam", state: "Andhra Pradesh", lat: 17.6868, lng: 83.2185 },
  { key: "vijayawada", name: "Vijayawada", state: "Andhra Pradesh", lat: 16.5062, lng: 80.648 },
  { key: "ahmedabad", name: "Ahmedabad", state: "Gujarat", lat: 23.0225, lng: 72.5714 },
] as const;

export function cityByKey(key: string): IndiaCity | null {
  return INDIA_CITIES.find((c) => c.key === key.toLowerCase()) ?? null;
}

/** Resolves location names to `geoTargetConstants/<id>` in a country. Injected. */
export type GeoResolver = (names: string[], countryCode: "IN") => Promise<string[]>;

export type IndiaTargetInput = { pins: string[]; cityKeys?: string[]; radiusKm?: number };

export type IndiaTargetPlan =
  | {
      ok: true;
      /** What goes to Google as location criteria. */
      geoTargetConstants: string[];
      /** Set only when nothing resolved by name: a radius around the city centre. */
      proximity: { lat: number; lng: number; radiusKm: number } | null;
      /** PINs Google did not resolve (shown to the advertiser). */
      droppedPins: string[];
      via: "pin" | "city" | "radius";
    }
  | { ok: false; error: "no_location" | "invalid_pin" | "too_many_pins" | "unknown_city"; detail: string };

export const MAX_PINS = 50;

export async function planIndiaTargets(input: IndiaTargetInput, resolve: GeoResolver): Promise<IndiaTargetPlan> {
  const pins: string[] = [];
  for (const raw of input.pins) {
    const p = normalizePin(raw);
    if (!p) return { ok: false, error: "invalid_pin", detail: `"${raw}" is not a valid 6-digit PIN code.` };
    if (!pins.includes(p)) pins.push(p);
  }
  if (pins.length > MAX_PINS) return { ok: false, error: "too_many_pins", detail: `At most ${MAX_PINS} PIN codes.` };
  const cities: IndiaCity[] = [];
  for (const k of input.cityKeys ?? []) {
    const c = cityByKey(k);
    if (!c) return { ok: false, error: "unknown_city", detail: `Unknown city "${k}".` };
    cities.push(c);
  }
  if (pins.length === 0 && cities.length === 0) {
    return { ok: false, error: "no_location", detail: "Add at least one PIN code or city." };
  }

  const radiusKm = Math.min(Math.max(Math.round(input.radiusKm ?? 10), 1), 50);
  if (pins.length > 0) {
    const found = await resolve(pins, "IN");
    // Google answers a list of constants, not which PIN each came from; a
    // shortfall means some were dropped. We report the count, not guess which.
    if (found.length >= pins.length) return { ok: true, geoTargetConstants: found, proximity: null, droppedPins: [], via: "pin" };
    if (found.length > 0) {
      return { ok: true, geoTargetConstants: found, proximity: null, droppedPins: pins.slice(found.length), via: "pin" };
    }
  }
  if (cities.length > 0) {
    const found = await resolve(cities.map((c) => `${c.name}, ${c.state}`), "IN");
    if (found.length > 0) return { ok: true, geoTargetConstants: found, proximity: null, droppedPins: pins, via: "city" };
    const c = cities[0]!;
    return { ok: true, geoTargetConstants: [], proximity: { lat: c.lat, lng: c.lng, radiusKm }, droppedPins: pins, via: "radius" };
  }
  return { ok: false, error: "no_location", detail: "Google did not recognise those PIN codes. Add a city to fall back to." };
}
