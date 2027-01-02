// Pure rules for the new-campaign wizard: which step may advance, ZIP/PIN
// parsing, the real-estate listing facts and the daily-budget bounds. No
// imports on purpose, so `node --test` runs them directly (see
// scripts/wizard-validators.test.mjs). Anything that needs a component or the
// API (claim checks, badge rules) is computed by the caller and passed in.

export type WizardForm = {
  name: string;
  businessName: string;
  landingUrl: string;
  zipInput: string;
  radiusMiles: string;
  dailyBudget: string;
  realtyType: string;
  beds: string;
  baths: string;
  ohDate: string;
  ohStart: string;
  ohEnd: string;
  street: string;
  city: string;
  addressState: string;
  addressZip: string;
};

export function parseZipInput(text: string): {
  zipCodes: string[];
  invalidZips: string[];
  mixedCountries: boolean;
} {
  const zipCodes = text
    .split(/[\s,]+/)
    .map((z) => z.trim())
    .filter(Boolean);
  // 5 digits = US ZIP, 6 digits = Indian PIN. Launch resolves them against one
  // country, so a campaign can't mix the two.
  const invalidZips = zipCodes.filter((z) => !/^\d{5}$|^\d{6}$/.test(z));
  const mixedCountries = invalidZips.length === 0 && new Set(zipCodes.map((z) => z.length)).size > 1;
  return { zipCodes, invalidZips, mixedCountries };
}

export function isAddressValid(f: Pick<WizardForm, "street" | "city" | "addressState" | "addressZip">): boolean {
  return (
    f.street.trim() !== "" &&
    f.city.trim() !== "" &&
    /^[A-Za-z]{2}$/.test(f.addressState.trim()) &&
    /^\d{5}$/.test(f.addressZip.trim())
  );
}

export function realtyFlags(f: WizardForm, housing: boolean) {
  const isListing = housing && f.realtyType === "listing";
  // "Just sold": the home's facts, no open house.
  const isSold = housing && f.realtyType === "sold";
  const isHome = isListing || isSold;
  // Open house: all three or none; end after start.
  const ohAny = f.ohDate !== "" || f.ohStart !== "" || f.ohEnd !== "";
  const ohValid = !ohAny || (f.ohDate !== "" && f.ohStart !== "" && f.ohEnd !== "" && f.ohEnd > f.ohStart);
  const bedsValid = f.beds.trim() === "" || /^\d{1,2}$/.test(f.beds.trim());
  const bathsValid = f.baths.trim() === "" || /^\d{1,2}(\.5)?$/.test(f.baths.trim());
  const realtyValid = !isHome || ((isSold || ohValid) && bedsValid && bathsValid);
  return { isListing, isSold, isHome, ohAny, ohValid, bedsValid, bathsValid, realtyValid };
}

export type BudgetBounds = {
  isIndia: boolean;
  /** USD cents (Google's Demand Gen minimum) and the API's maximum. */
  minCents: number;
  maxCents: number;
  /** Rupees, whole; the form field holds rupees and parses to "cents" x100. */
  indiaMin: number;
  indiaMax: number;
};

export function isBudgetOutOfRange(budgetCents: number | null, b: BudgetBounds): boolean {
  if (budgetCents === null) return false;
  return b.isIndia
    ? budgetCents < b.indiaMin * 100 || budgetCents > b.indiaMax * 100
    : budgetCents < b.minCents || budgetCents > b.maxCents;
}

/** Step 1 (Business). */
export function canAdvanceFromBusiness(i: {
  form: WizardForm;
  category: string;
  housing: boolean;
  addressValid: boolean;
  realtyValid: boolean;
  claimBlocked: boolean;
}): boolean {
  const { form } = i;
  return Boolean(
    form.name.trim() &&
      form.businessName.trim() &&
      i.category &&
      // Optional (no website is fine), but if typed it must be a real link.
      (form.landingUrl.trim() === "" || /^https?:\/\//i.test(form.landingUrl.trim())) &&
      (!i.housing || (i.addressValid && i.realtyValid)) &&
      // Claim checks: only a housing exclusion blocks.
      !i.claimBlocked,
  );
}

/** A link to one YouTube video or Short. Mirrors api/src/lib/youtube/existing.ts, which decides. */
export function isYoutubeLink(text: string): boolean {
  const t = text.trim();
  return /^(https?:\/\/)?((www\.|m\.)?youtube\.com\/(watch\?(.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)[A-Za-z0-9_-]{11}(?![A-Za-z0-9_-])/i.test(t);
}

/** Step 2 (Photos or video, and the optional extras). */
export function canAdvanceFromCreative(i: {
  useVideo: boolean;
  /** A file was chosen, or a YouTube link typed. */
  hasVideoFile: boolean;
  rightsAttested: boolean;
  selectedPhotoCount: number;
  beforeAfterReady: boolean;
  /** badgeViolation(...) or extrasProblem(...) is non-null. */
  extrasInvalid: boolean;
}): boolean {
  const media = i.useVideo
    ? i.hasVideoFile && i.rightsAttested
    : i.selectedPhotoCount >= 1 && i.beforeAfterReady;
  return media && !i.extrasInvalid;
}

/** Optional, but a half-made pair or an unticked box must be fixed first. */
export function isBeforeAfterReady(i: {
  show: boolean;
  hasHalfPair: boolean;
  completePairCount: number;
  attested: boolean;
}): boolean {
  return !i.show || (!i.hasHalfPair && (i.completePairCount === 0 || i.attested));
}

/** Step 3 (Where and budget). */
export function canAdvanceFromReach(i: {
  housing: boolean;
  /** A whole country was chosen, so no codes are needed. */
  wholeCountry?: boolean;
  zipCodes: string[];
  invalidZips: string[];
  mixedCountries: boolean;
  budgetCents: number | null;
  budgetOutOfRange: boolean;
  targetZipsError: string | null;
}): boolean {
  return (
    (i.housing || i.wholeCountry || (i.zipCodes.length > 0 && i.invalidZips.length === 0 && !i.mixedCountries)) &&
    i.budgetCents !== null &&
    !i.budgetOutOfRange &&
    (i.wholeCountry || !i.targetZipsError)
  );
}

/** Customer ZIPs from the extras are added to targeting: too many, or mixed countries. */
export function targetZipsProblem(i: {
  addCustomerZips: boolean;
  extrasError: boolean;
  targetZips: string[];
}): boolean {
  return (
    i.addCustomerZips &&
    !i.extrasError &&
    (i.targetZips.length > 50 || new Set(i.targetZips.map((z) => z.length)).size > 1)
  );
}
