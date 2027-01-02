// Whole-country targeting (content creators, 2027-01-02). Pure: no db, no fetch.
//
// A shop targets ZIP/PIN codes. A YouTube channel has no "near me", so its
// campaign names one or more countries instead. Deliberately a short list, not
// Google's full table: each one is a market we have checked.

// Google's country geo targets are 2000 + the ISO 3166-1 numeric code
// (IN = 356, US = 840).
// https://developers.google.com/google-ads/api/data/geotargets
export const TARGET_COUNTRIES = {
  IN: { label: "India", geoTargetConstant: "geoTargetConstants/2356" },
  US: { label: "United States", geoTargetConstant: "geoTargetConstants/2840" },
} as const;

export type TargetCountry = keyof typeof TARGET_COUNTRIES;
export const TARGET_COUNTRY_CODES = Object.keys(TARGET_COUNTRIES) as [TargetCountry, ...TargetCountry[]];

/**
 * Google's ids for these countries. Throws on an unknown code rather than
 * dropping it: a shorter list would quietly change who is paying to see what.
 */
export function countryGeoTargets(codes: readonly string[]): string[] {
  return codes.map((c) => {
    const country = TARGET_COUNTRIES[c as TargetCountry];
    if (!country) throw new Error(`Unknown target country: ${c}`);
    return country.geoTargetConstant;
  });
}

export function countryLabels(codes: readonly string[]): string {
  return codes.map((c) => TARGET_COUNTRIES[c as TargetCountry]?.label ?? c).join(" and ");
}
