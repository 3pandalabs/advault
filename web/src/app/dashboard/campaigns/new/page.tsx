"use client";

import { INDIA_MAX_DAILY_BUDGET_INR, INDIA_MIN_DAILY_BUDGET_INR, inr, monthlyEquivalentInr } from "@/lib/india";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  ApiError,
  assetDownloadUrl,
  createCampaign,
  generateCreatives,
  getNewAdQuote,
  getPlaceDetails,
  orderNewAd,
  getMe,
  listAssets,
  uploadAsset,
  uploadCreativeVideo,
  type Asset,
  type PlaceDetails,
} from "@/lib/api/browser";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { FieldHint, Input, Label, Textarea } from "@/components/ui/input";
import { parseDollarsToCents } from "@/lib/utils";
import {
  MAX_DAILY_BUDGET_CENTS,
  minDailyBudgetCents,
  type RunDays,
  wizardTopupKey,
} from "@/lib/budget";
import { TopUpPicker } from "@/components/TopUpPicker";
import { PlanPriceLines } from "@/components/PlanPriceLines";
import { AppPaymentsNotice, useInAndroidApp } from "@/components/AppPayments";
import { SuggestionChips } from "@/components/SuggestionChips";
import { MetaPlatformPicker, type AdPlatform } from "@/components/MetaPlatformPicker";
import { ClaimWarnings, hasBlockedClaim } from "@/components/ClaimWarnings";
import { PlanOfferBuilder } from "@/components/PlanOfferBuilder";
import { OfferPresetButtons } from "@/components/OfferPresetButtons";
import { callToActionSuggestions, campaignNameSuggestions } from "@/lib/suggestions";
import { AudienceFiltersEditor, HOUSING_NOTICE } from "@/components/AudienceFiltersEditor";
import { actsAsAdmin } from "@/lib/testMode";
import { ScriptProgress } from "../[campaignId]/render-progress";
import { BeforeAfterEditor, completePairs, hasHalfPair, type DraftPair } from "@/components/BeforeAfterEditor";
import { BEFORE_AFTER_ERRORS, beforeAfterAllowed } from "@/lib/beforeAfter";
import { CHOSEN_PARAM, TestCustomerPicker } from "./test-customer-picker";
import { BadgePicker, EMPTY_BADGES, type BadgeDraft } from "@/components/BadgePicker";
import { AttestationChecks, useAttestation } from "@/components/AttestationChecks";
import { CategoryExtrasFields, NeighborPriceField } from "@/components/CategoryExtrasFields";
import { categoryKey } from "@/lib/categories/key";
import { BADGE_DETAIL, badgeOptions, badgeViolation } from "@/lib/categories/badges";
import { WhatsAppPrompt } from "@/components/WhatsAppOptIn";
import { FindOnGoogle } from "@/components/FindOnGoogle";
import { clearPendingPlace, readPendingPlace } from "@/lib/pendingPlace";
import { categoryFromPlaceType, splitUsAddress } from "@/lib/places";
import { EXTRAS_DETAIL, extrasFor, extrasProblem, parseZips, type CategoryExtras } from "@/lib/categories/extras";

import {
  AUDIENCE_FILTERS_ENABLED,
  CATEGORIES,
  filtersForSave,
  isHousingCategory,
  type AudienceFilters,
} from "@/lib/audience";

// Called from the submit handler only (not during render).
const startedNow = () => Date.now();

// The three-step wizard. Steps are local state rather than routes: the whole
// flow is one create-then-generate transaction, and a per-step URL would let a
// browser back button land on step 3 of a campaign that was never created.
//
// Nothing chargeable happens here. The campaign is created as a draft and the
// creatives render for free; spending is a separate, explicit action on the
// campaign page.

// Every ad is made in BOTH shapes (2026-11-17, Anil): no choice is offered.
// Google serves the 9:16 cut on Shorts and the 16:9 one in-stream, so one
// shape alone silently halves where the ad can run. Same price either way.
const FORMATS = [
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

const MAX_PHOTOS = 5;

// Mirror the API's bounds (lib/budget.ts) so the form says so up front instead
// of the server rejecting it after submit. The wizard is USD only.
const MIN_DAILY_BUDGET_CENTS = minDailyBudgetCents("USD"); // $5, Google's Demand Gen minimum

// API field names -> the label the advertiser sees, for naming rejected fields.
const FIELD_LABELS: Record<string, string> = {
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

const PRESET_CATEGORIES: readonly string[] = CATEGORIES;

const noopSubscribe = () => () => {};

const OFFER_EXAMPLES: Record<string, string> = {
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

const PHOTO_TIPS: Record<string, string> = {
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

function photoTip(category: string): string {
  if (isHousingCategory(category)) return PHOTO_TIPS["Real estate"];
  return PHOTO_TIPS[category] ?? "A photo of you, your team at work, or a happy customer (with their permission).";
}

/** The category's example offer, or null when there is only the generic hint. */
// "Other" or a category typed in: still one tap to a starting point (the
// "This is our example. Change it…" warning shows until they edit it).
const GENERIC_OFFER_EXAMPLE =
  "10% off your first visit this month. Family-run, friendly service, same-week appointments.";

function offerExample(category: string, isListing: boolean): string {
  if (isHousingCategory(category)) return isListing ? LISTING_EXAMPLE : AGENT_EXAMPLE;
  return OFFER_EXAMPLES[category] ?? GENERIC_OFFER_EXAMPLE;
}

function offerPlaceholder(category: string, isListing: boolean): string {
  // The placeholder shows the category's own example; with none, what to write.
  if (isHousingCategory(category) || OFFER_EXAMPLES[category]) return offerExample(category, isListing);
  return "Your deal or price, how long it lasts, and what makes you the one to call.";
}

export default function NewCampaignPage() {
  const router = useRouter();
  const [step, setStep] = useState(1);
  // "How long should your ad run?" 1 week by default: the smallest total.
  // Always on: the stop-date option was removed (owner, 2026-11-19).
  const runDays: RunDays = null;
  // "Add to your ad budget": only picked here (nothing is charged in the
  // wizard); the campaign page's budget card starts on this amount.
  const [topupCents, setTopupCents] = useState<number>(5_000);
  // India pilot (admin preview, lib/india): an IN-region account budgets in
  // rupees per day (paise on the wire) and may pick a voiceover language.
  const [isIndia, setIsIndia] = useState(false);
  const [voiceLanguage, setVoiceLanguage] = useState<"en-IN" | "hi" | "te">("en-IN");
  // Set while the API writes the script for a free/admin ad (~20 s).
  const [writingSince, setWritingSince] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // TODO(play-billing): in the Android app the wizard saves the campaign but
  // never starts the $10 checkout; they pay for the ad on the website.
  const inApp = useInAndroidApp();
  const [isAdmin, setIsAdmin] = useState(false);
  // Admin-only (and only while the API has Meta ads on): where the ad runs.
  const [platform, setPlatform] = useState<AdPlatform>("youtube");
  // Admin testing as a customer / test customer: prices shown at the test price.
  const [testMode, setTestMode] = useState(false);
  // Internal accounts (our own apps) may also use their own video (#121); it
  // still waits for admin review and uses the customer limits.
  const [isInternal, setIsInternal] = useState(false);
  const canOwnVideo = isAdmin || isInternal;
  // Admin testing (test mode or inside a test customer): ask "Who are you
  // testing as?" first. null = not asked (a customer) or already answered.
  const [askWho, setAskWho] = useState<{ currentName: string | null } | null>(null);
  // Where the ad video comes from: photos (AdVault makes it) or a finished MP4
  // the advertiser uploads, in which case nothing is generated. A customer's
  // upload is reviewed by AdVault before it can be launched; an admin's is
  // approved on upload.
  const [source, setSource] = useState<"photos" | "video">("photos");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  // Admins / internal: their own cut in the OTHER shape too (optional),
  // uploaded after the first; skipped = AdVault makes it from the first.
  const [secondVideoFile, setSecondVideoFile] = useState<File | null>(null);
  // The two required ticks (claims true + media rights, api lib/compliance).
  const [ticks, setTicks, attestation] = useAttestation();
  const [rightsAttested, setRightsAttested] = useState(false);
  const useVideo = source === "video";
  // Must match api/src/lib/uploads/policy.ts.
  const videoLimits = isAdmin ? { minSeconds: 5, maxSeconds: 180 } : { minSeconds: 6, maxSeconds: 60 };

  // Step 1 — assets
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  // Photos the advertiser marked as showing people (motion goes to these
  // first), and, for real estate, the agent's own photo.
  const [peopleIds, setPeopleIds] = useState<string[]>([]);
  const [portrait, setPortrait] = useState<{ id: string; url: string } | null>(null);
  const [portraitBusy, setPortraitBusy] = useState(false);
  // Photos added under "You and your team" (always people).
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  // "Show your work: before & after" (trades only, lib/beforeAfter).
  const [baPairs, setBaPairs] = useState<DraftPair[]>([]);
  const [baAttested, setBaAttested] = useState(false);

  // Step 3 — "Make your ad stronger" (optional, per category): sent with the
  // create so the first ad uses them.
  const [badgeDraft, setBadgeDraft] = useState<BadgeDraft>(EMPTY_BADGES);
  const [extrasDraft, setExtrasDraft] = useState<CategoryExtras>({});
  const [customerZipText, setCustomerZipText] = useState("");
  const [zipsIntoTargeting, setZipsIntoTargeting] = useState(true);
  // null = the default (use the order link when no website was given).
  const [orderAsLink, setOrderAsLink] = useState<boolean | null>(null);
  const [neighborOffer, setNeighborOffer] = useState<string | null>(null);

  // Step 2 — targeting
  const [form, setForm] = useState({
    name: "",
    businessName: "",
    businessCategory: "",
    callToAction: "Visit our website",
    landingUrl: "",
    offerDetails: "",
    zipInput: "",
    radiusMiles: "10",
    // Google's $5/day Demand Gen minimum.
    dailyBudget: "5",
    // Real estate only: the listing (or office) the radius is drawn around,
    // the kind of ad, and the listing facts the script uses.
    realtyType: "listing",
    price: "",
    beds: "",
    baths: "",
    ohDate: "",
    ohStart: "",
    ohEnd: "",
    street: "",
    city: "",
    addressState: "",
    addressZip: "",
  });
  // "Find your business on Google" (optional): only the place id is saved.
  const [place, setPlace] = useState<PlaceDetails | null>(null);
  const [showRating, setShowRating] = useState(false);
  function fillFromPlace(d: PlaceDetails) {
    setPlace(d);
    setShowRating(false);
    const cat = categoryFromPlaceType(d.primaryType);
    if (cat) setCategoryChoice(cat);
    const addr = splitUsAddress(d.address);
    setForm((f) => ({
      ...f,
      businessName: d.name || f.businessName,
      landingUrl: d.website ?? f.landingUrl,
      zipInput: d.zip && !f.zipInput.trim() ? d.zip : f.zipInput,
      // Real estate: the office / listing address the radius is drawn around.
      street: f.street || addr.street,
      city: f.city || d.city || addr.city,
      addressState: f.addressState || addr.state,
      addressZip: f.addressZip || d.zip || "",
    }));
  }
  // A business picked on the landing page: look it up now that we are signed
  // in and fill FindOnGoogle, once. Quietly skipped on any failure.
  useEffect(() => {
    const p = readPendingPlace();
    if (!p) return;
    clearPendingPlace();
    getPlaceDetails(p.placeId)
      .then(fillFromPlace)
      .catch(() => undefined);
  }, []);
  // The category dropdown; "Other" reveals the free-text box (form.businessCategory).
  const [categoryChoice, setCategoryChoice] = useState<string>("");
  const [audienceFilters, setAudienceFilters] = useState<AudienceFilters>({});
  // The signup profile, kept so a field changed from it can be put back in one tap.
  const [profile, setProfile] = useState({ businessName: "", customCategory: "" });

  // Step 3 — formats
  const aspectRatios: ("16:9" | "9:16")[] = FORMATS.map((f) => f.value);
  // Keep it running subscribers pay per ad; null means the ad is included.
  const [newAdPrice, setNewAdPrice] = useState<string | null>(null);
  const [freeAd, setFreeAd] = useState(false);

  useEffect(() => {
    // Prefill from the profile so an advertiser who filled this in at signup
    // does not type it again.
    getMe()
      .then((me) => {
        setIsAdmin(actsAsAdmin(me));
        if (me.region === "IN") {
          setIsIndia(true);
          setForm((f) => ({ ...f, dailyBudget: String(INDIA_MIN_DAILY_BUDGET_INR) }));
        }
        setIsInternal(me.isInternal === true);
        const testing = me.isTestCustomer === true || (me.role === "admin" && me.testAsCustomer === true);
        setTestMode(testing);
        const answered = new URLSearchParams(window.location.search).has(CHOSEN_PARAM);
        if (testing && !answered) {
          setAskWho({ currentName: me.isTestCustomer ? (me.businessName ?? me.displayName ?? "this test customer") : null });
        }
        const profileCategory = me.businessCategory ?? "";
        const preset = PRESET_CATEGORIES.includes(profileCategory) && profileCategory !== "Other";
        setCategoryChoice((c) => c || (preset ? profileCategory : profileCategory ? "Other" : ""));
        setProfile({ businessName: me.businessName ?? "", customCategory: preset ? "" : profileCategory });
        setForm((f) => ({
          ...f,
          businessName: f.businessName || (me.businessName ?? ""),
          businessCategory: f.businessCategory || (preset ? "" : profileCategory),
          name: f.name || (me.businessName ? `${me.businessName} — local reach` : ""),
        }));
      })
      .catch(() => undefined);

    listAssets().then(setAssets).catch(() => undefined);
    getNewAdQuote()
      .then((q) => {
        setNewAdPrice(q.required ? (q.display ?? null) : null);
        setFreeAd(!!q.required && !!q.freeLaunchOffer);
      })
      .catch(() => undefined);
  }, []);

  // Thumbnails are short-lived presigned URLs fetched one per asset. Kept in
  // state rather than rendered straight from the key because the key is not a
  // URL — the bucket is private and has no public domain attached, by design.
  useEffect(() => {
    for (const asset of assets) {
      if (thumbs[asset.id]) continue;
      assetDownloadUrl(asset.r2Key)
        .then(({ url }) => setThumbs((t) => ({ ...t, [asset.id]: url })))
        .catch(() => undefined);
    }
  }, [assets, thumbs]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const fill = (k: keyof typeof form) => (text: string) => setForm((f) => ({ ...f, [k]: text }));

  const zipCodes = form.zipInput
    .split(/[\s,]+/)
    .map((z) => z.trim())
    .filter(Boolean);
  // 5 digits = US ZIP, 6 digits = Indian PIN. Launch resolves them against one
  // country, so a campaign can't mix the two.
  const invalidZips = zipCodes.filter((z) => !/^\d{5}$|^\d{6}$/.test(z));
  const mixedCountries =
    invalidZips.length === 0 && new Set(zipCodes.map((z) => z.length)).size > 1;
  // The category actually saved: a preset, or the free text behind "Other".
  const category = categoryChoice === "Other" ? form.businessCategory.trim() : categoryChoice;
  // US housing ads (Google policy): no ZIPs, no age/gender/family filters —
  // a radius around the listing instead. The API enforces the same rule.
  const housing = isHousingCategory(category);
  const addressValid =
    form.street.trim() !== "" &&
    form.city.trim() !== "" &&
    /^[A-Za-z]{2}$/.test(form.addressState.trim()) &&
    /^\d{5}$/.test(form.addressZip.trim());
  const isListing = housing && form.realtyType === "listing";
  // "Just sold" (lib/realty): the home's facts, no open house.
  const isSold = housing && form.realtyType === "sold";
  const isHome = isListing || isSold;
  // Open house: all three or none; end after start.
  const ohAny = form.ohDate !== "" || form.ohStart !== "" || form.ohEnd !== "";
  const ohValid = !ohAny || (form.ohDate !== "" && form.ohStart !== "" && form.ohEnd !== "" && form.ohEnd > form.ohStart);
  const bedsValid = form.beds.trim() === "" || /^\d{1,2}$/.test(form.beds.trim());
  const bathsValid = form.baths.trim() === "" || /^\d{1,2}(\.5)?$/.test(form.baths.trim());
  const realtyValid = !isHome || ((isSold || ohValid) && bedsValid && bathsValid);
  const budgetCents = parseDollarsToCents(form.dailyBudget);
  const budgetOutOfRange = isIndia
    ? budgetCents !== null && (budgetCents < INDIA_MIN_DAILY_BUDGET_INR * 100 || budgetCents > INDIA_MAX_DAILY_BUDGET_INR * 100)
    : budgetCents !== null && (budgetCents < MIN_DAILY_BUDGET_CENTS || budgetCents > MAX_DAILY_BUDGET_CENTS);

  // A phone or tablet (touch-first screen): offer "Take photo" beside the picker.
  // False on the server and during hydration, so the markup matches.
  const hasCamera = useSyncExternalStore(
    noopSubscribe,
    () => window.matchMedia("(pointer: coarse)").matches,
    () => false,
  );

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of files) {
        const asset = await uploadAsset(file, "photo");
        setAssets((a) => [asset, ...a]);
        setSelectedAssetIds((s) => (s.length < MAX_PHOTOS ? [...s, asset.id] : s));
      }
    } catch {
      // Almost always one of two things, and both are invisible from the API
      // side — the browser's preflight failing because the bucket has no CORS
      // policy, or R2 rejecting a checksum baked into the presigned URL. Both
      // are covered in infra/r2-setup.md.
      setError("Upload failed. Check your connection and try again.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  function toggleAsset(id: string) {
    setSelectedAssetIds((s) =>
      s.includes(id) ? s.filter((x) => x !== id) : s.length < MAX_PHOTOS ? [...s, id] : s,
    );
  }

  async function onFinish() {
    if (!attestation) {
      setError("Tick both boxes to confirm your ad is truthful and that you have the rights to your photos and videos.");
      return;
    }
    setBusy(true);
    setError(null);

    const dailyBudgetCents = parseDollarsToCents(form.dailyBudget);
    if (!dailyBudgetCents) {
      setError("Enter a daily budget as a number, for example 15.");
      setBusy(false);
      return;
    }

    // What shapes the first ad (badges, category extras, before & after) goes
    // IN the create, so it is on the campaign before the ad is made or paid
    // for: the generate call below and the paid order (made later on the
    // campaign page) both read it from the row. The API checks it with the
    // same rules as the campaign page and refuses the whole create on a
    // problem, so nothing is left half-saved.
    const pairs = showBeforeAfter ? completePairs(baPairs) : [];
    try {
      const campaign = await createCampaign({
        name: form.name.trim(),
        businessName: form.businessName.trim(),
        businessCategory: category,
        callToAction: form.callToAction.trim(),
        landingUrl: useOrderAsLink ? (extrasToSave.orderUrl ?? null) : form.landingUrl.trim() || null,
        offerDetails: form.offerDetails.trim() || null,
        targetZipCodes: housing ? [] : targetZips,
        badges: badgeDraft.ids.length > 0 ? { ...badgeSel, attested: badgeDraft.attested } : null,
        categoryExtras: Object.keys(extrasToSave).length > 0 ? extrasToSave : null,
        beforeAfter: pairs.length > 0 ? { pairs, attested: baAttested } : null,
        googlePlaceId: place?.placeId ?? null,
        showGoogleRating: Boolean(place?.ratingEligible && showRating),
        targetAddress: housing
          ? {
              street: form.street.trim(),
              city: form.city.trim(),
              state: form.addressState.trim().toUpperCase(),
              postalCode: form.addressZip.trim(),
            }
          : null,
        radiusMiles: Number(form.radiusMiles),
        dailyBudgetCents,
        ...(isIndia ? { currencyCode: "INR" as const, voiceLanguage } : {}),
        runDays,
        audienceFilters: filtersForSave(audienceFilters, housing),
        realty: !housing
          ? null
          : form.realtyType === "agent"
            ? { adType: "agent" }
            : {
                adType: isSold ? "sold" : "listing",
                price: form.price.trim() || null,
                beds: form.beds.trim() ? Number(form.beds) : null,
                baths: form.baths.trim() ? Number(form.baths) : null,
                openHouse: isListing && ohAny ? { date: form.ohDate, start: form.ohStart, end: form.ohEnd } : null,
              },
      });

      try {
        sessionStorage.setItem(wizardTopupKey(campaign.id), String(topupCents));
      } catch {
        /* storage blocked: the card falls back to its default */
      }

      // 202 — the API writes the scripts and queues the renders, then returns.
      // Encoding takes ~30s per creative, so the campaign page polls rather
      // than this request blocking on ffmpeg.
      if (useVideo && videoFile) {
        // The upload replaces generation entirely: generating as well would put
        // AdVault-made videos into the same ad as the uploaded one.
        try {
          const first = await uploadCreativeVideo(campaign.id, videoFile, videoLimits, attestation!);
          if (secondVideoFile) {
            const other = first.aspectRatio === "9:16" ? "16:9" : "9:16";
            await uploadCreativeVideo(campaign.id, secondVideoFile, videoLimits, attestation!, other);
          }
        } catch (err) {
          const code = err instanceof ApiError ? err.code : err instanceof Error ? err.message : "error";
          // The campaign exists; send them to it, where the upload card retries.
          setError(`The campaign was created, but the video upload failed (${code}). Opening the campaign so you can upload it again…`);
          setTimeout(() => router.push(`/dashboard/campaigns/${campaign.id}`), 2500);
          return;
        }
      } else if (newAdPrice && !freeAd && inApp) {
        // Android app: the campaign is saved; the ad is paid for on the website.
      } else if (newAdPrice) {
        // Pay first; the campaign page makes the ad once the payment lands.
        const { checkout } = await orderNewAd(campaign.id, { ...adChoices(), attestation: attestation! });
        if (checkout.redirectUrl) {
          window.location.assign(checkout.redirectUrl);
          return;
        }
      } else {
        setWritingSince(startedNow());
        await generateCreatives(campaign.id, { ...adChoices(), attestation: attestation! });
      }
      router.push(`/dashboard/campaigns/${campaign.id}${platform !== "youtube" ? `?platform=${platform}` : ""}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === "invalid_request") {
        const named = (err.fields ?? []).map((f) => FIELD_LABELS[f] ?? f);
        setError(
          named.length > 0
            ? `Please check: ${[...new Set(named)].join(", ")}.`
            : "Some details were rejected. Check the budget, landing URL and ZIP/PIN codes.",
        );
      } else if (err instanceof ApiError && err.detail) {
        // Targeting rules (housing policy, missing ZIPs/address), badges,
        // extras and before & after carry a sentence written for the advertiser.
        setError(err.detail);
      } else if (err instanceof ApiError && BEFORE_AFTER_ERRORS[err.code]) {
        setError(BEFORE_AFTER_ERRORS[err.code]!);
      } else {
        setError("Could not create the campaign. Please try again.");
      }
      setBusy(false);
      setWritingSince(null);
    }
  }

  // What the ad is made from: the chosen photos in order, then the agent's
  // photo (real estate) last, at most MAX_PHOTOS in all.
  function adChoices() {
    const agent = housing && portrait ? portrait.id : null;
    const photos = selectedAssetIds.filter((id) => id !== agent).slice(0, agent ? MAX_PHOTOS - 1 : MAX_PHOTOS);
    const assetIds = agent ? [...photos, agent] : photos;
    return {
      assetIds,
      aspectRatios,
      peopleAssetIds: peopleIds.filter((id) => assetIds.includes(id)),
      portraitAssetId: agent,
    };
  }

  async function onTeamUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of files) {
        const asset = await uploadAsset(file, "photo");
        setAssets((a) => [asset, ...a]);
        setTeamIds((t) => [...t, asset.id]);
        setPeopleIds((p) => [...p, asset.id]);
        setSelectedAssetIds((sel) => (sel.length < MAX_PHOTOS ? [...sel, asset.id] : sel));
      }
    } catch {
      setError("Upload failed. Check your connection and try again.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function onPortrait(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setPortraitBusy(true);
    setError(null);
    try {
      const asset = await uploadAsset(file, "photo");
      setPortrait({ id: asset.id, url: URL.createObjectURL(file) });
    } catch {
      setError("Photo upload failed. Check your connection and try again.");
    } finally {
      setPortraitBusy(false);
      e.target.value = "";
    }
  }

  const showBeforeAfter = !useVideo && beforeAfterAllowed(category);

  // "Make your ad stronger" (step 3): badges and category extras, only what
  // applies to this category (lib/categories). Skipped for an uploaded video.
  const catKey = categoryKey(category);
  const badgeOpts = useVideo ? [] : badgeOptions(catKey);
  const extrasAvail = useVideo ? [] : extrasFor(catKey);
  const badgeSel = {
    ids: badgeDraft.ids,
    ...(badgeDraft.ids.includes("license_number") ? { licenseNumber: badgeDraft.licenseNumber.trim() } : {}),
  };
  const badgeProblem = badgeViolation(catKey, badgeSel, badgeDraft.attested);
  const customerZips = extrasAvail.includes("neighborZips") ? parseZips(customerZipText) : [];
  // Only filled fields, only this category's (an empty field means none).
  const extrasToSave: CategoryExtras = {};
  const dish = extrasDraft.spotlight;
  const dishPhoto = dish?.assetId && selectedAssetIds.includes(dish.assetId) ? dish.assetId : null;
  if (extrasAvail.includes("spotlight") && dish && (dish.dish.trim() || dish.price?.trim() || dishPhoto)) {
    extrasToSave.spotlight = { dish: dish.dish.trim(), price: dish.price?.trim() || null, assetId: dishPhoto };
  }
  if (extrasAvail.includes("orderUrl") && extrasDraft.orderUrl?.trim()) extrasToSave.orderUrl = extrasDraft.orderUrl.trim();
  if (extrasAvail.includes("makes") && extrasDraft.makes?.length) extrasToSave.makes = extrasDraft.makes;
  if (customerZips.length > 0) extrasToSave.neighborZips = customerZips;
  const extrasError = extrasProblem(catKey, extrasToSave);
  // Restaurant: the order link becomes the ad's link (ticked by default when
  // no website was given; the owner can untick it).
  const useOrderAsLink = Boolean(extrasToSave.orderUrl) && !extrasError && (orderAsLink ?? form.landingUrl.trim() === "");
  // Landscaping: the customers' ZIPs are added to where the ad shows.
  const addCustomerZips = customerZips.length > 0 && zipsIntoTargeting;
  const targetZips = addCustomerZips ? [...new Set([...zipCodes, ...customerZips])] : zipCodes;
  const targetZipsError =
    addCustomerZips && !extrasError && (targetZips.length > 50 || new Set(targetZips.map((z) => z.length)).size > 1)
      ? "Together with the ZIP codes from step 1 that is more than 50, or a mix of US ZIP and Indian PIN codes."
      : null;
  const extrasReady = !badgeProblem && !extrasError && !targetZipsError;
  const showExtras = badgeOpts.length > 0 || extrasAvail.length > 0;
  // Optional, but a half-made pair or an unticked box must be fixed first.
  const beforeAfterReady =
    !showBeforeAfter || (!hasHalfPair(baPairs) && (completePairs(baPairs).length === 0 || baAttested));
  const canAdvanceFrom1 = useVideo
    ? videoFile !== null && rightsAttested
    : selectedAssetIds.length >= 1 && beforeAfterReady;
  const canAdvanceFrom2 =
    form.name.trim() &&
    form.businessName.trim() &&
    category &&
    // Optional (no website is fine), but if typed it must be a real link.
    (form.landingUrl.trim() === "" || /^https?:\/\//i.test(form.landingUrl.trim())) &&
    (housing ? addressValid && realtyValid : zipCodes.length > 0 && invalidZips.length === 0 && !mixedCountries) &&
    budgetCents !== null &&
    !budgetOutOfRange &&
    // Claim checks (lib/categories/claims): only a housing exclusion blocks.
    !hasBlockedClaim(category, form.offerDetails);

  if (askWho) {
    return (
      <div>
        <h1 className="mb-6 text-2xl font-semibold tracking-tight">New campaign</h1>
        <TestCustomerPicker currentName={askWho.currentName} onContinue={() => setAskWho(null)} />
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">New campaign</h1>

      <ol className="mt-6 mb-8 flex items-center gap-2 text-sm">
        {(useVideo ? ["Where & how much", "Video"] : ["Where & how much", "Photos", showExtras ? "Extras" : "Formats"]).map((label, i, all) => (
          <li key={label} className="flex items-center gap-2">
            <span
              className={
                step === i + 1
                  ? "rounded-full bg-amber-400 px-3 py-1 font-medium text-zinc-950"
                  : step > i + 1
                    ? "rounded-full bg-white/10 px-3 py-1 text-zinc-300"
                    : "rounded-full border border-white/10 px-3 py-1 text-zinc-500"
              }
            >
              {i + 1}. {label}
            </span>
            {i < all.length - 1 && <span className="text-zinc-700">—</span>}
          </li>
        ))}
      </ol>

      {error && (
        <p className="mb-4 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-200">
          {error}
        </p>
      )}

      {/* "Use my own video" is admin-only for launch (2026-11-16): every upload
          needs a human review and skips the paid ad. Customers email us; internal
          accounts (our own apps) get it too, behind the same review. */}
      {step === 2 && !canOwnVideo && (
        <p className="mb-4 text-sm text-zinc-400">
          Already have a video ad? Email{" "}
          <a href="mailto:3pandas@3pandalabs.com" className="text-amber-300 underline">
            3pandas@3pandalabs.com
          </a>{" "}
          and we&apos;ll help.
        </p>
      )}
      {step === 2 && canOwnVideo && (
        <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Ad video source">
          {(
            [
              ["photos", "Use photos — AdVault makes the video"],
              ["video", "Use my own video"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={source === value}
              onClick={() => setSource(value)}
              className={`rounded-lg border px-4 py-2 text-sm ${
                source === value
                  ? "border-amber-400 bg-amber-400/10 text-amber-200"
                  : "border-white/10 text-zinc-400 hover:border-white/25"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {step === 2 && useVideo && (
        <Card>
          <CardTitle>Upload the finished ad video</CardTitle>
          <CardDescription>
            One MP4, vertical (9:16) or wide (16:9): we make the other shape for you. At least 720p,{" "}
            {videoLimits.minSeconds}–{videoLimits.maxSeconds} seconds, up to 200 MB. AdVault makes no
            videos for this campaign.
            {isAdmin
              ? " As an admin, your upload is approved straight away and published to YouTube."
              : " AdVault reviews every uploaded video before it can run, usually within a day; Launch unlocks once it's approved. Google reviews the ad again after launch."}
          </CardDescription>
          <label className="mt-4 flex items-start gap-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={rightsAttested}
              onChange={(e) => setRightsAttested(e.target.checked)}
            />
            <span>
              I own or have the rights to everything in this video, including the music. No
              copyrighted music.
            </span>
          </label>
          <div className="mt-5">
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
              <input
                type="file"
                accept="video/mp4"
                className="hidden"
                onChange={(e) => setVideoFile(e.target.files?.[0] ?? null)}
              />
              {videoFile ? "Choose a different video" : "Choose video"}
            </label>
            {videoFile && (
              <p className="mt-3 text-sm text-zinc-300">
                {videoFile.name} · {(videoFile.size / (1024 * 1024)).toFixed(1)} MB
              </p>
            )}
          </div>
          {videoFile && (
            <div className="mt-5 rounded-md border border-white/10 p-3">
              <p className="text-sm text-zinc-200">Your video in the other shape (optional)</p>
              <p className="mt-1 text-xs text-zinc-400">
                Vertical 9:16 for Shorts and widescreen 16:9 for YouTube. If you skip it, we make the other shape
                from your video.
              </p>
              <label className="mt-3 inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
                <input
                  type="file"
                  accept="video/mp4"
                  className="hidden"
                  onChange={(e) => setSecondVideoFile(e.target.files?.[0] ?? null)}
                />
                {secondVideoFile ? "Choose a different video" : "Add the other shape"}
              </label>
              {secondVideoFile && (
                <p className="mt-2 text-sm text-zinc-300">
                  {secondVideoFile.name} · {(secondVideoFile.size / (1024 * 1024)).toFixed(1)} MB{" "}
                  <button type="button" className="ml-2 text-xs underline" onClick={() => setSecondVideoFile(null)}>
                    Remove
                  </button>
                </p>
              )}
            </div>
          )}
          <AttestationChecks className="mt-5" value={ticks} onChange={setTicks} disabled={busy} />
          <div className="mt-6 flex justify-between">
            <Button variant="ghost" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button onClick={onFinish} disabled={busy || !canAdvanceFrom1 || !canAdvanceFrom2 || !attestation}>
              {busy ? "Creating and uploading…" : "Create campaign and upload video"}
            </Button>
          </div>
        </Card>
      )}

      {step === 2 && !useVideo && (
        <Card>
          <CardTitle>{isListing ? "Photos of the home" : housing ? "Photos of your work" : "Photos of your business"}</CardTitle>
          <CardDescription>
            Three to five works best. These become the scenes in your ad, so pick shots you
            would show a customer.
          </CardDescription>
          <p className="mt-3 rounded-lg border border-amber-400/20 bg-amber-400/5 px-3 py-2 text-sm text-zinc-300">
            <span className="font-medium text-amber-300">{housing ? "What to show." : "Include people."}</span>{" "}
            {photoTip(category)}
            {housing ? "" : " Ads with real people from your business feel alive: we animate those photos first."}
          </p>

          <div className="mt-5 flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={onUpload}
                disabled={uploading}
              />
              {uploading ? "Uploading…" : "Choose photos"}
            </label>
            {/* Phones only: capture opens the rear camera directly (Chrome asks
                for camera permission the first time, in the Android app too).
                On a desktop it would just open the same file picker twice. */}
            {hasCamera && (
              <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
                <input
                  type="file"
                  accept="image/jpeg"
                  capture="environment"
                  className="hidden"
                  onChange={onUpload}
                  disabled={uploading}
                />
                Take photo
              </label>
            )}
          </div>
          <div>
            {/* AVIF is deliberately absent from the accept list: the renderer's
                alpine ffmpeg has no AVIF decoder, so it would upload cleanly
                and then fail at encode time. */}
            <FieldHint>JPEG, PNG or WebP. Up to {MAX_PHOTOS} photos per ad.</FieldHint>
          </div>

          {assets.length > 0 && (
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {assets.filter((a) => !teamIds.includes(a.id)).map((asset) => {
                const index = selectedAssetIds.indexOf(asset.id);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => toggleAsset(asset.id)}
                    className={`relative aspect-square overflow-hidden rounded-lg border-2 transition-colors ${
                      index >= 0 ? "border-amber-400" : "border-white/10 hover:border-white/25"
                    }`}
                  >
                    {thumbs[asset.id] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={thumbs[asset.id]}
                        alt={asset.originalFilename ?? "Uploaded photo"}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="flex h-full items-center justify-center text-xs text-zinc-600">
                        …
                      </span>
                    )}
                    {index >= 0 && (
                      <span className="absolute top-1 left-1 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-xs font-semibold text-zinc-950">
                        {index + 1}
                      </span>
                    )}
                    {index >= 0 && (
                      <span
                        role="checkbox"
                        aria-checked={peopleIds.includes(asset.id)}
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPeopleIds((p) => (p.includes(asset.id) ? p.filter((x) => x !== asset.id) : [...p, asset.id]));
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== " " && e.key !== "Enter") return;
                          e.preventDefault();
                          e.stopPropagation();
                          setPeopleIds((p) => (p.includes(asset.id) ? p.filter((x) => x !== asset.id) : [...p, asset.id]));
                        }}
                        className={`absolute bottom-1 left-1 right-1 rounded-md px-2 py-1 text-center text-[11px] font-medium ${
                          peopleIds.includes(asset.id) ? "bg-amber-400 text-zinc-950" : "bg-black/70 text-zinc-200 hover:bg-black/85"
                        }`}
                      >
                        {peopleIds.includes(asset.id) ? "✓ People in it" : "People in it?"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <p className="mt-4 text-xs text-zinc-500">
            Selected photos play in the order you picked them. Tap &quot;People in it?&quot; on
            any that show people.
          </p>

          <div className="mt-8 border-t border-white/10 pt-6">
            <h3 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
              {housing ? "Your photo" : "You and your team"}
              <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                Highly recommended
              </span>
            </h3>
            <p className="mt-1 text-sm text-zinc-400">
              {housing
                ? "A clear photo of you, the agent. It closes the ad next to your call to action: people call a face they recognise."
                : "Real people make a local ad. A photo of you, your staff at work, or a happy customer (with their permission). We animate these first."}
            </p>
            {housing ? (
              <div className="mt-3 flex items-center gap-3">
                {portrait ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={portrait.url} alt="Your photo" className="h-20 w-20 rounded-full object-cover ring-2 ring-amber-400" />
                ) : (
                  <span className="flex h-20 w-20 items-center justify-center rounded-full border border-dashed border-white/20 text-xs text-zinc-500">
                    You
                  </span>
                )}
                <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={onPortrait} disabled={portraitBusy} />
                  {portraitBusy ? "Uploading…" : portrait ? "Change photo" : "Add your photo"}
                </label>
                {portrait && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setPortrait(null)}>
                    Remove
                  </Button>
                )}
              </div>
            ) : (
              <>
                <label className="mt-3 inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
                  <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={onTeamUpload} disabled={uploading} />
                  {uploading ? "Uploading…" : "Add photos of people"}
                </label>
                {teamIds.length > 0 && (
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {assets.filter((a) => teamIds.includes(a.id)).map((asset) => {
                      const index = selectedAssetIds.indexOf(asset.id);
                      return (
                        <button
                          key={asset.id}
                          type="button"
                          onClick={() => toggleAsset(asset.id)}
                          className={`relative aspect-square overflow-hidden rounded-lg border-2 transition-colors ${
                            index >= 0 ? "border-amber-400" : "border-white/10 hover:border-white/25"
                          }`}
                        >
                          {thumbs[asset.id] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={thumbs[asset.id]} alt={asset.originalFilename ?? "Photo of people"} className="h-full w-full object-cover" />
                          ) : (
                            <span className="flex h-full items-center justify-center text-xs text-zinc-600">…</span>
                          )}
                          {index >= 0 && (
                            <span className="absolute top-1 left-1 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-xs font-semibold text-zinc-950">
                              {index + 1}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {showBeforeAfter && (
            <div className="mt-8 border-t border-white/10 pt-6">
              <h3 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
                Show your work: before &amp; after
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-300">
                  Optional
                </span>
              </h3>
              <p className="mt-1 text-sm text-zinc-400">
                Up to two jobs: a photo from before you started and one of the finished work, taken from about the same
                spot. Your ad shows the before, then wipes to the after. These photos are used exactly as you took them:
                no touch-ups and no animation.
              </p>
              <BeforeAfterEditor
                pairs={baPairs}
                attested={baAttested}
                onChange={(p, a) => {
                  setBaPairs(p);
                  setBaAttested(a);
                }}
                disabled={busy}
              />
              {!beforeAfterReady && (
                <p className="mt-2 text-sm text-amber-300">
                  {hasHalfPair(baPairs)
                    ? "Each job needs both a before and an after photo (or remove it)."
                    : "Tick the box to confirm these are real photos of your own work."}
                </p>
              )}
            </div>
          )}

          <div className="mt-6 flex justify-between">
            <Button variant="ghost" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button onClick={() => setStep(3)} disabled={!canAdvanceFrom1}>
              Continue
            </Button>
          </div>
        </Card>
      )}

      {step === 1 && (
        <Card>
          <CardTitle>Where should this run, and for how much?</CardTitle>
          <CardDescription>
            Only people in these areas will see the ad, so none of your budget reaches anyone
            who cannot become a customer.
          </CardDescription>

          <div className="mt-5 space-y-4">
            <div>
              <FindOnGoogle
                initialName={form.businessName || profile.businessName}
                onPick={fillFromPlace}
                picked={place ? { name: place.name, address: place.address } : null}
                onClear={() => {
                  setPlace(null);
                  setShowRating(false);
                }}
              />
              {place?.ratingEligible && place.rating !== null && place.ratingCount !== null && (
                <label className="mt-2 flex items-start gap-2 text-sm text-zinc-300">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 shrink-0 accent-amber-400"
                    checked={showRating}
                    onChange={(e) => setShowRating(e.target.checked)}
                  />
                  <span>
                    Show my Google rating in the ad
                    <span className="block text-xs text-zinc-500">
                      &ldquo;★ {place.rating.toFixed(1)} on Google ({place.ratingCount} reviews)&rdquo;, checked again when
                      your ad is made. Only the stars and the count, never anyone&apos;s review.
                    </span>
                  </span>
                </label>
              )}
            </div>

            <div>
              <Label htmlFor="name">Campaign name</Label>
              <Input id="name" value={form.name} onChange={set("name")} required />
              <SuggestionChips
                targetId="name"
                fieldLabel="campaign name"
                value={form.name}
                suggestions={campaignNameSuggestions(form.businessName || profile.businessName)}
                onPick={fill("name")}
              />
              <FieldHint>Only you see this.</FieldHint>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="businessName">Business name</Label>
                <Input id="businessName" value={form.businessName} onChange={set("businessName")} />
                <SuggestionChips
                  targetId="businessName"
                  fieldLabel="business name"
                  value={form.businessName}
                  suggestions={[profile.businessName]}
                  onPick={fill("businessName")}
                />
              </div>
              <div>
                <Label htmlFor="categoryChoice">Category</Label>
                <select
                  id="categoryChoice"
                  value={categoryChoice}
                  onChange={(e) => setCategoryChoice(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/15 bg-white/5 px-3 text-sm text-zinc-100 focus:border-amber-400/60 focus:outline-none focus:ring-1 focus:ring-amber-400/60"
                >
                  <option value="" className="bg-zinc-900">
                    Choose…
                  </option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c} className="bg-zinc-900">
                      {c === "Real estate" ? "Real estate (agent, listings, open house)" : c}
                    </option>
                  ))}
                </select>
                {categoryChoice === "Other" && (
                  <Input
                    id="businessCategory"
                    aria-label="Your category"
                    className="mt-2"
                    value={form.businessCategory}
                    onChange={set("businessCategory")}
                    placeholder="Pet grooming"
                    maxLength={80}
                  />
                )}
                {categoryChoice === "Other" && (
                  <SuggestionChips
                    targetId="businessCategory"
                    fieldLabel="your category"
                    value={form.businessCategory}
                    suggestions={[profile.customCategory]}
                    onPick={fill("businessCategory")}
                  />
                )}
              </div>
            </div>

            {housing && (
              <div>
                <Label>What is this ad for?</Label>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {[
                    { v: "listing", t: "A listing or open house", h: "One home for sale: the address, price and open house time are in the ad." },
                    { v: "agent", t: "Me, as an agent", h: "Promote yourself and the area you serve, not one home." },
                    { v: "sold", t: "Just sold", h: "A home you just sold: shows the neighbors you get results. No open house." },
                  ].map((o) => (
                    <label
                      key={o.v}
                      className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${form.realtyType === o.v ? "border-amber-400/70 bg-amber-400/5" : "border-white/15 bg-white/[0.02] hover:border-white/25"}`}
                    >
                      <input
                        type="radio"
                        name="realtyType"
                        value={o.v}
                        checked={form.realtyType === o.v}
                        onChange={() => setForm((f) => ({ ...f, realtyType: o.v }))}
                        className="mt-1 accent-amber-400"
                      />
                      <span>
                        <span className="block text-sm font-medium text-zinc-100">{o.t}</span>
                        <span className="block text-xs text-zinc-500">{o.h}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {housing ? (
              <div>
                <Label htmlFor="street">{isListing ? "Listing address" : isSold ? "Address of the home you sold" : "Office address, or the center of the area you serve"}</Label>
                <FieldHint>
                  Housing ads in the US can&apos;t target ZIP codes (Google policy), so we show
                  your ad to people within the radius below of this address.
                  {isHome ? " The street is said in the ad." : " Only the city appears in the ad."}
                </FieldHint>
                <div className="mt-2 grid gap-2 sm:grid-cols-6">
                  <Input
                    id="street"
                    className="sm:col-span-6"
                    placeholder="123 Main St"
                    value={form.street}
                    onChange={set("street")}
                    maxLength={200}
                  />
                  <Input
                    aria-label="City"
                    className="sm:col-span-3"
                    placeholder="City"
                    value={form.city}
                    onChange={set("city")}
                    maxLength={100}
                  />
                  <Input
                    aria-label="State"
                    className="sm:col-span-1"
                    placeholder="TX"
                    maxLength={2}
                    value={form.addressState}
                    onChange={set("addressState")}
                  />
                  <Input
                    aria-label="ZIP"
                    className="sm:col-span-2"
                    placeholder="78701"
                    inputMode="numeric"
                    maxLength={5}
                    value={form.addressZip}
                    onChange={set("addressZip")}
                  />
                </div>
                {isHome && (
                  <>
                    <div className="mt-4 grid gap-2 sm:grid-cols-3">
                      <div>
                        <Label htmlFor="price">Price</Label>
                        <Input id="price" placeholder="$489,000" maxLength={20} value={form.price} onChange={set("price")} />
                      </div>
                      <div>
                        <Label htmlFor="beds">Bedrooms</Label>
                        <Input id="beds" inputMode="numeric" placeholder="3" maxLength={2} value={form.beds} onChange={set("beds")} />
                      </div>
                      <div>
                        <Label htmlFor="baths">Bathrooms</Label>
                        <Input id="baths" inputMode="decimal" placeholder="2.5" maxLength={4} value={form.baths} onChange={set("baths")} />
                      </div>
                    </div>
                    {(!bedsValid || !bathsValid) && (
                      <p className="mt-1.5 text-xs text-red-300">Bedrooms is a whole number; bathrooms can end in .5.</p>
                    )}
                    {isListing && (
                    <div className="mt-4">
                      <Label htmlFor="ohDate">Open house (optional)</Label>
                      <div className="mt-2 grid gap-2 sm:grid-cols-3">
                        <Input id="ohDate" type="date" aria-label="Open house date" value={form.ohDate} onChange={set("ohDate")} />
                        <Input type="time" aria-label="Starts" value={form.ohStart} onChange={set("ohStart")} />
                        <Input type="time" aria-label="Ends" value={form.ohEnd} onChange={set("ohEnd")} />
                      </div>
                      {ohValid ? (
                        <FieldHint>
                          Date, start and end. The ad says it, for example &quot;Open house Sunday, 1–4 PM&quot;. With an
                          open house, your ad stops by itself at the end of that day.
                        </FieldHint>
                      ) : (
                        <p className="mt-1.5 text-xs text-red-300">Fill in the date, start and end, with the end after the start.</p>
                      )}
                    </div>
                    )}
                  </>
                )}
              </div>
            ) : (
            <div>
              <Label htmlFor="zipInput">Target ZIP or PIN codes</Label>
              <Textarea
                id="zipInput"
                value={form.zipInput}
                onChange={set("zipInput")}
                placeholder="94110, 94103 — or 560038, 560008"
                className="min-h-20"
              />
              {invalidZips.length > 0 ? (
                <p className="mt-1.5 text-xs text-red-300">
                  Not a 5-digit US ZIP or 6-digit Indian PIN code: {invalidZips.join(", ")}
                </p>
              ) : mixedCountries ? (
                <p className="mt-1.5 text-xs text-red-300">
                  Use either US ZIP codes or Indian PIN codes in one campaign, not both.
                </p>
              ) : (
                <FieldHint>
                  {zipCodes.length > 0
                    ? `${zipCodes.length} ${zipCodes[0].length === 6 ? "PIN" : "ZIP"} code${zipCodes.length === 1 ? "" : "s"}`
                    : "5-digit US ZIP or 6-digit Indian PIN. Separate with commas or spaces."}
                </FieldHint>
              )}
            </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="radiusMiles">Radius (miles)</Label>
                <Input
                  id="radiusMiles"
                  type="number"
                  min={1}
                  max={50}
                  value={form.radiusMiles}
                  onChange={set("radiusMiles")}
                />
                <FieldHint>
                  {housing
                    ? "How far around the listing to reach. Max 50."
                    : "How far around those codes to reach. Max 50."}
                </FieldHint>
              </div>
            </div>

            {isIndia ? (
              <div className="space-y-4 rounded-lg border border-sky-400/30 bg-sky-400/10 p-4">
                <p className="text-sm font-medium text-sky-100">India pilot (admin preview): free, you pay Google directly</p>
                <div>
                  <Label htmlFor="dailyBudgetInr">Daily budget (Rs)</Label>
                  <Input
                    id="dailyBudgetInr"
                    inputMode="numeric"
                    value={form.dailyBudget}
                    onChange={set("dailyBudget")}
                  />
                  <FieldHint>
                    {budgetOutOfRange
                      ? `Between ${inr(INDIA_MIN_DAILY_BUDGET_INR)} and ${inr(INDIA_MAX_DAILY_BUDGET_INR)} a day.`
                      : `About ${inr(monthlyEquivalentInr(Number(form.dailyBudget) || 0))} a month. Minimum ${inr(INDIA_MIN_DAILY_BUDGET_INR)} a day. AdVault charges nothing; your own card pays Google.`}
                  </FieldHint>
                </div>
                <div>
                  <Label htmlFor="voiceLanguage">Voiceover language</Label>
                  <select
                    id="voiceLanguage"
                    value={voiceLanguage}
                    onChange={(e) => setVoiceLanguage(e.target.value as "en-IN" | "hi" | "te")}
                    className="mt-1.5 h-10 w-full rounded-lg border border-white/15 bg-white/5 px-3 text-sm text-zinc-100"
                  >
                    <option value="en-IN">English</option>
                    <option value="hi">Hindi (pending: needs native review)</option>
                    <option value="te">Telugu (pending: needs native review)</option>
                  </select>
                  <FieldHint>Hindi and Telugu voiceovers are not generated yet. Choosing one only records the request.</FieldHint>
                </div>
              </div>
            ) : (
            <div>
              <Label>Choose your monthly ad budget</Label>
              <div className="mt-1.5">
                <TopUpPicker
                  mode="choose"
                  currency="USD"
                  value={topupCents}
                  onChange={setTopupCents}
                />
              </div>
            </div>
            )}


            <div>
              <Label htmlFor="landingUrl">Your website (optional)</Label>
              <Input
                id="landingUrl"
                type="url"
                placeholder="https://mikesplumbing.com"
                value={form.landingUrl}
                onChange={set("landingUrl")}
              />
              <FieldHint>
                Optional. YouTube needs a website link before your ad goes live. No website yet? Don&apos;t
                worry, we&apos;ve got you covered: we can make you one in minutes, with no hassle and at almost no cost.
              </FieldHint>
            </div>

            <div>
              <Label htmlFor="callToAction">Call to action</Label>
              <Input
                id="callToAction"
                maxLength={40}
                value={form.callToAction}
                onChange={set("callToAction")}
              />
              <SuggestionChips
                targetId="callToAction"
                fieldLabel="call to action"
                value={form.callToAction}
                suggestions={callToActionSuggestions(category, isListing)}
                onPick={fill("callToAction")}
              />
            </div>

            <div>
              <Label htmlFor="offerDetails" className="flex items-center gap-2">
                Your offer and what makes you different
                <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                  Highly recommended
                </span>
              </Label>
              <Textarea
                id="offerDetails"
                maxLength={2000}
                value={form.offerDetails}
                onChange={set("offerDetails")}
                placeholder={offerPlaceholder(category, isListing)}
                // Tab on the empty box takes the suggested text (like a
                // code-editor suggestion); the chip below does the same on
                // a phone, which has no Tab key.
                onKeyDown={(e) => {
                  const example = offerExample(category, isListing);
                  if (e.key === "Tab" && !e.shiftKey && example && form.offerDetails.trim() === "") {
                    e.preventDefault();
                    setForm((f) => ({ ...f, offerDetails: example }));
                  }
                }}
                className="min-h-24"
              />
              <SuggestionChips
                targetId="offerDetails"
                fieldLabel="offer"
                value={form.offerDetails}
                suggestions={[offerExample(category, isListing)]}
                onPick={fill("offerDetails")}
              />
              <OfferPresetButtons
                category={category}
                onPick={(p) => setForm((f) => ({ ...f, offerDetails: p.offer, callToAction: p.callToAction }))}
              />
              <PlanOfferBuilder
                category={category}
                currencyCode="USD"
                onUse={(text) => setForm((f) => ({ ...f, offerDetails: text }))}
              />
              <ClaimWarnings category={category} text={form.offerDetails} />
              {form.offerDetails.trim() !== "" && form.offerDetails === offerExample(category, isListing) ? (
                <p className="mt-1.5 text-xs text-amber-300/90">
                  This is our example. Change the prices and details so every word is true for your
                  business: your ad will say exactly this.
                </p>
              ) : form.offerDetails.trim() === "" ? (
                <p className="mt-1.5 text-xs text-amber-300/90">
                  This is what your ad says. Leave it empty and the ad can only say your name and
                  what you do: no price, no deal, no reason to call you today. A price or discount
                  appears in the ad only if you write it here.
                </p>
              ) : (
                <FieldHint>
                  Used to write the script. Only include things that are true: your ad is a public
                  statement about your business.
                </FieldHint>
              )}
            </div>

            {AUDIENCE_FILTERS_ENABLED ? (
              <AudienceFiltersEditor
                value={audienceFilters}
                onChange={setAudienceFilters}
                housing={housing}
              />
            ) : (
              housing && (
                <p className="rounded-lg border border-sky-400/30 bg-sky-400/10 px-3 py-2 text-xs text-sky-200">
                  {HOUSING_NOTICE}
                </p>
              )
            )}
          </div>

          <div className="mt-6 flex justify-end">
            <Button onClick={() => setStep(2)} disabled={!canAdvanceFrom2}>
              Continue
            </Button>
          </div>
        </Card>
      )}

      {step === 3 && showExtras && (
        <Card className="mb-4">
          <CardTitle>Make your ad stronger (optional)</CardTitle>
          <CardDescription>Add only what is true. Skip anything you like: your ad works without it.</CardDescription>

          {badgeOpts.length > 0 && (
            <div className="mt-5">
              <h3 className="text-base font-semibold text-zinc-100">Badges</h3>
              <p className="mt-1 mb-3 text-sm text-zinc-400">Show customers why they can trust you.</p>
              <BadgePicker options={badgeOpts} value={badgeDraft} onChange={setBadgeDraft} disabled={busy} />
              {badgeProblem && <p className="mt-2 text-sm text-amber-300">{BADGE_DETAIL[badgeProblem]}</p>}
            </div>
          )}

          {extrasAvail.length > 0 && (
            <div className={badgeOpts.length > 0 ? "mt-6 border-t border-white/10 pt-6" : "mt-5"}>
              <CategoryExtrasFields
                available={extrasAvail}
                value={extrasDraft}
                onChange={setExtrasDraft}
                photos={selectedAssetIds.map((id) => ({
                  id,
                  url: thumbs[id],
                  label: assets.find((a) => a.id === id)?.originalFilename ?? undefined,
                }))}
                zipText={customerZipText}
                onZipText={setCustomerZipText}
                disabled={busy}
                orderUrlAction={
                  extrasToSave.orderUrl && !extrasError ? (
                    <label className="flex items-start gap-2 text-sm text-zinc-300">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={useOrderAsLink}
                        onChange={(e) => setOrderAsLink(e.target.checked)}
                        disabled={busy}
                      />
                      <span>Send people from my ad to this link</span>
                    </label>
                  ) : null
                }
                zipsAction={
                  <>
                    {customerZips.length > 0 && (
                      <label className="flex items-start gap-2 text-sm text-zinc-300">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={zipsIntoTargeting}
                          onChange={(e) => setZipsIntoTargeting(e.target.checked)}
                          disabled={busy}
                        />
                        <span>Also show my ad in these ZIP codes</span>
                      </label>
                    )}
                    <NeighborPriceField
                      disabled={busy}
                      onUse={(text) => {
                        setForm((f) => ({ ...f, offerDetails: text }));
                        setNeighborOffer(text);
                      }}
                    />
                    {neighborOffer && form.offerDetails === neighborOffer && (
                      <p className="text-xs text-emerald-300">Your offer now reads like this.</p>
                    )}
                  </>
                }
              />
              {extrasError && <p className="mt-2 text-sm text-amber-300">{EXTRAS_DETAIL[extrasError]}</p>}
              {targetZipsError && <p className="mt-2 text-sm text-amber-300">{targetZipsError}</p>}
            </div>
          )}
        </Card>
      )}

      {step === 3 && <MetaPlatformPicker value={platform} onChange={setPlatform} />}

      {step === 3 && (
        <Card>
          <CardTitle>Your ad comes in two shapes</CardTitle>
          <CardDescription>
            We make both, at no extra cost. YouTube shows each one where it fits best, so your
            ad can appear in more places for the same budget.
          </CardDescription>

          <ul className="mt-5 space-y-3">
            {FORMATS.map((f) => (
              <li key={f.value} className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
                <span className="block text-sm font-medium text-zinc-100">{f.label}</span>
                <span className="block text-xs text-zinc-500">{f.hint}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-zinc-500">
            The words on screen are written separately for each, because a vertical screen has
            less room for them.
          </p>

          {freeAd ? (
            <p className="mt-5 text-sm text-zinc-400">
              Launch offer: your first ad is free (normally $10).
              We write the script and render your videos. Nothing runs until you launch.
            </p>
          ) : newAdPrice && inApp ? (
            <div className="mt-5 space-y-2 text-sm text-zinc-400">
              <p>We save your campaign now. Making the ad costs {newAdPrice}, including up to two redos.</p>
              <AppPaymentsNotice />
            </div>
          ) : newAdPrice ? (
            <p className="mt-5 text-sm text-zinc-400">
              Making your ad costs {newAdPrice}, including up to two redos. You pay now, then we
              write the script and render your videos. Nothing runs until you launch.
            </p>
          ) : null}
          {newAdPrice && !freeAd && !inApp ? (
            <PlanPriceLines className="mt-4 rounded-lg border border-white/10 p-3" testMode={testMode} />
          ) : null}
          {freeAd || newAdPrice ? null : (
            <p className="mt-5 text-sm text-zinc-400">
              We will write the script and render your videos. Nothing is charged and no ad runs
              until you connect Google Ads and launch — and even then the campaign is created
              paused.
            </p>
          )}

          {writingSince !== null && (
            <div className="mt-6">
              <ScriptProgress startedAt={writingSince} />
            </div>
          )}

          {/* Optional WhatsApp number for offer changes later. Skippable. */}
          <WhatsAppPrompt className="mt-6" title="Optional: change your offer later from WhatsApp" />

          <AttestationChecks className="mt-6" value={ticks} onChange={setTicks} disabled={busy} />

          <div className="mt-6 flex justify-between">
            <Button variant="ghost" onClick={() => setStep(2)}>
              Back
            </Button>
            <Button onClick={onFinish} disabled={busy || !extrasReady || !attestation}>
              {busy
                ? "Creating…"
                : freeAd
                  ? "Make my free ad"
                  : newAdPrice && inApp
                    ? "Save my campaign"
                    : newAdPrice
                      ? `Pay ${newAdPrice} and make my ad`
                      : "Generate my ads"}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
