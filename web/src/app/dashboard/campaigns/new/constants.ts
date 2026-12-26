import { minDailyBudgetCents } from "@/lib/budget";
import { CATEGORIES, isHousingCategory } from "@/lib/audience";

// Every ad is made in BOTH shapes (2026-11-17, Anil): no choice is offered.
// Google serves the 9:16 cut on Shorts and the 16:9 one in-stream, so one
// shape alone silently halves where the ad can run. Same price either way.
export const FORMATS = [
  {
    value: "16:9" as const,
    label: "Widescreen (16:9)",
    hint: "Plays before and during YouTube videos: on TVs, laptops and phones held sideways.",
  },
  {
    value: "9:16" as const,
    label: "Vertical (9:16)",
    hint: "Fills the whole phone screen in the YouTube Shorts feed, where many people now watch.",
  },
];

export const MAX_PHOTOS = 5;

// Mirror the API's bounds (lib/budget.ts) so the form says so up front instead
// of the server rejecting it after submit. The wizard is USD only.
export const MIN_DAILY_BUDGET_CENTS = minDailyBudgetCents("USD"); // $5, Google's Demand Gen minimum

// API field names -> the label the advertiser sees, for naming rejected fields.
export const FIELD_LABELS: Record<string, string> = {
  name: "campaign name",
  businessName: "business name",
  businessCategory: "category",
  callToAction: "call to action",
  landingUrl: "website link",
  offerDetails: "offer details",
  targetZipCodes: "ZIP/PIN codes",
  radiusMiles: "radius",
  dailyBudgetCents: "daily budget",
  targetAddress: "listing address",
  audienceFilters: "who should see it",
};

export const PRESET_CATEGORIES: readonly string[] = CATEGORIES;

export const noopSubscribe = () => () => {};

export const OFFER_EXAMPLES: Record<string, string> = {
  Plumbing: "$49 drain cleaning this month. Same-day service, 7 days a week. Licensed, family-run since 1998.",
  Electrical: "Free estimates on panel upgrades. EV charger installs from $599. Licensed and insured.",
  HVAC: "AC tune-up $79 until June 30. 24/7 emergency repairs. Financing available.",
  Dentistry: "New patient exam, cleaning and X-rays $49. Evening and Saturday appointments. Most insurance accepted.",
  Restaurant: "Lunch special $12.99, Mon–Fri. Wood-fired pizza, fresh pasta. Free delivery within 3 miles.",
  Landscaping: "Spring cleanup from $149. Weekly mowing from $35. Free quotes, same week.",
  "Auto repair": "Oil change $39.99. Free brake check. Most repairs done same day, 12-month warranty.",
  "Car wash": "Full-service wash $19. $5 off your first visit. No appointment needed, open 7 days.",
  "Cleaning services": "First home clean 20% off. Eco-friendly products. Insured, background-checked cleaners.",
};
const LISTING_EXAMPLE =
  "New roof 2024, updated kitchen with quartz counters, fenced backyard, two-car garage. Walk to Maple Park.";
const AGENT_EXAMPLE =
  "Sold 40+ homes in Austin last year. Free home valuation. Available evenings and weekends.";

export const PHOTO_TIPS: Record<string, string> = {
  Plumbing: "A photo of you or your crew at a job, or with your van.",
  Electrical: "A photo of you or your electrician at work.",
  HVAC: "A photo of your technician at a unit, or with your truck.",
  Dentistry: "A photo of your dentist with a patient, and your front-desk team.",
  Restaurant: "A photo of your cooks in the kitchen, or staff serving guests.",
  Landscaping: "A photo of your crew working on a yard.",
  "Auto repair": "A photo of your mechanic working on a car.",
  "Car wash": "A photo of your team washing a car, and a clean car leaving.",
  "Cleaning services": "A photo of your cleaners at work.",
  "Real estate": "For a listing, the home itself: outside, the main rooms, the yard. Add your own photo below.",
};

export function photoTip(category: string): string {
  if (isHousingCategory(category)) return PHOTO_TIPS["Real estate"];
  return PHOTO_TIPS[category] ?? "A photo of you, your team at work, or a happy customer (with their permission).";
}

/** The category's example offer, or null when there is only the generic hint. */
// "Other" or a category typed in: still one tap to a starting point (the
// "This is our example. Change it…" warning shows until they edit it).
const GENERIC_OFFER_EXAMPLE =
  "10% off your first visit this month. Family-run, friendly service, same-week appointments.";

export function offerExample(category: string, isListing: boolean): string {
  if (isHousingCategory(category)) return isListing ? LISTING_EXAMPLE : AGENT_EXAMPLE;
  return OFFER_EXAMPLES[category] ?? GENERIC_OFFER_EXAMPLE;
}

export function offerPlaceholder(category: string, isListing: boolean): string {
  // The placeholder shows the category's own example; with none, what to write.
  if (isHousingCategory(category) || OFFER_EXAMPLES[category]) return offerExample(category, isListing);
  return "Your deal or price, how long it lasts, and what makes you the one to call.";
}
