// Whole-country targeting, for a YouTube channel rather than a shop.
// Mirrors api/src/lib/audience/countries.ts.
export const TARGET_COUNTRIES = { IN: "India", US: "United States" } as const;
export type TargetCountry = keyof typeof TARGET_COUNTRIES;
export const COUNTRY_CODES = Object.keys(TARGET_COUNTRIES) as TargetCountry[];

export const countryNames = (codes: readonly TargetCountry[]) => codes.map((c) => TARGET_COUNTRIES[c] ?? c).join(" and ");

/** "333026, 333001 within 10 miles", "30 miles around …" or "All of India". */
export function areaLabel(c: {
  targetCountries?: TargetCountry[] | null;
  targetAddress: { street: string; city: string } | null;
  targetZipCodes: string[];
  radiusMiles: number;
}): string {
  if (c.targetCountries?.length) return `All of ${countryNames(c.targetCountries)}`;
  if (c.targetAddress) return `${c.radiusMiles} miles around ${c.targetAddress.street}, ${c.targetAddress.city}`;
  return `${c.targetZipCodes.join(", ")} within ${c.radiusMiles} miles`;
}
