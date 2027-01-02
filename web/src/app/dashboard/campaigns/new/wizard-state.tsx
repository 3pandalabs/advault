"use client";

import { INDIA_MAX_DAILY_BUDGET_INR, INDIA_MIN_DAILY_BUDGET_INR } from "@/lib/india";
import { useRouter } from "next/navigation";
import { errorCode, track } from "@/lib/track";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  ApiError,
  assetDownloadUrl,
  createCampaign,
  generateCreatives,
  getNewAdQuote,
  getPlaceDetails,
  orderNewAd,
  getMe,
  linkYoutubeVideo,
  listAssets,
  uploadAsset,
  uploadCreativeVideo,
  type Asset,
  type PlaceDetails,
} from "@/lib/api/browser";
import { COUNTRY_CODES, type TargetCountry } from "@/lib/countries";
import { parseDollarsToCents } from "@/lib/utils";
import { MAX_DAILY_BUDGET_CENTS, type RunDays, wizardTopupKey } from "@/lib/budget";
import { useInAndroidApp } from "@/components/AppPayments";
import { type AdPlatform } from "@/components/MetaPlatformPicker";
import { hasBlockedClaim } from "@/components/ClaimWarnings";
import { actsAsAdmin } from "@/lib/testMode";
import { completePairs, hasHalfPair, type DraftPair } from "@/components/BeforeAfterEditor";
import { BEFORE_AFTER_ERRORS, beforeAfterAllowed } from "@/lib/beforeAfter";
import { CHOSEN_PARAM } from "./test-customer-picker";
import { EMPTY_BADGES, type BadgeDraft } from "@/components/BadgePicker";
import { attestationOf, type AttestationTicks } from "@/components/AttestationChecks";
import { categoryKey } from "@/lib/categories/key";
import { badgeOptions, badgeViolation } from "@/lib/categories/badges";
import { clearPendingPlace, readPendingPlace } from "@/lib/pendingPlace";
import { categoryFromPlaceType, splitUsAddress } from "@/lib/places";
import { extrasFor, extrasProblem, parseZips, type CategoryExtras } from "@/lib/categories/extras";
import { filtersForSave, isHousingCategory, type AudienceFilters } from "@/lib/audience";
import { FIELD_LABELS, FORMATS, MAX_PHOTOS, MIN_DAILY_BUDGET_CENTS, noopSubscribe, PRESET_CATEGORIES } from "./constants";
import {
  canAdvanceFromBusiness,
  canAdvanceFromCreative,
  canAdvanceFromReach,
  isAddressValid,
  isBeforeAfterReady,
  isBudgetOutOfRange,
  parseZipInput,
  realtyFlags,
  isYoutubeLink,
  targetZipsProblem,
} from "./validators";
import { clearDraft, loadDraft, resumeStep, saveDraft } from "./persist";

// Called from the submit handler only (not during render).
const startedNow = () => Date.now();

// The four-step wizard (Business, Photos or video, Where and budget, Review).
// Steps are local state rather than routes: the whole flow is one
// create-then-generate transaction, and a per-step URL would let a browser
// back button land on a step of a campaign that was never created.
//
// Nothing chargeable happens here. The campaign is created as a draft and the
// creatives render for free; spending is a separate, explicit action on the
// campaign page.

export const STEP_COUNT = 4;

export type WizardForm = {
  name: string;
  businessName: string;
  businessCategory: string;
  callToAction: string;
  landingUrl: string;
  offerDetails: string;
  zipInput: string;
  radiusMiles: string;
  dailyBudget: string;
  realtyType: string;
  price: string;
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

export type WizardState = {
  step: number;
  /** Account id the draft belongs to; null until /auth/me answers. */
  userId: string | null;
  /** True once /auth/me answered and a saved draft (if any) was applied. */
  ready: boolean;
  // "Add to your ad budget": only picked here (nothing is charged in the
  // wizard); the campaign page's budget card starts on this amount.
  topupCents: number;
  // India pilot (admin preview, lib/india): an IN-region account budgets in
  // rupees per day (paise on the wire) and may pick a voiceover language.
  isIndia: boolean;
  voiceLanguage: "en-IN" | "hi" | "te";
  // Set while the API writes the script for a free/admin ad (~20 s).
  writingSince: number | null;
  error: string | null;
  busy: boolean;
  isAdmin: boolean;
  // Admin-only (and only while the API has Meta ads on): where the ad runs.
  platform: AdPlatform;
  // Admin testing as a customer / test customer: prices shown at the test price.
  testMode: boolean;
  // Internal accounts (our own apps) may also use their own video (#121).
  isInternal: boolean;
  // Admin testing: ask "Who are you testing as?" first. null = not asked.
  askWho: { currentName: string | null } | null;
  // Where the ad video comes from: photos (AdVault makes it), a finished MP4,
  // or a video already on the creator's own YouTube channel.
  source: "photos" | "video" | "youtube";
  youtubeUrl: string;
  // "" = near me (ZIP/PIN codes); a country = all of it (content creators).
  country: TargetCountry | "";
  videoFile: File | null;
  secondVideoFile: File | null;
  // The two required ticks (claims true + media rights, api lib/compliance).
  ticks: AttestationTicks;
  rightsAttested: boolean;
  assets: Asset[];
  selectedAssetIds: string[];
  thumbs: Record<string, string>;
  peopleIds: string[];
  portrait: { id: string; url: string } | null;
  portraitBusy: boolean;
  teamIds: string[];
  uploading: boolean;
  baPairs: DraftPair[];
  baAttested: boolean;
  badgeDraft: BadgeDraft;
  extrasDraft: CategoryExtras;
  customerZipText: string;
  zipsIntoTargeting: boolean;
  // null = the default (use the order link when no website was given).
  orderAsLink: boolean | null;
  neighborOffer: string | null;
  form: WizardForm;
  // "Find your business on Google" (optional): only the place id is saved.
  place: PlaceDetails | null;
  showRating: boolean;
  // The category dropdown; "Other" reveals the free-text box (form.businessCategory).
  categoryChoice: string;
  audienceFilters: AudienceFilters;
  // The signup profile, kept so a field changed from it can be put back in one tap.
  profile: { businessName: string; customCategory: string };
  // Keep-it-running subscribers pay per ad; null means the ad is included.
  newAdPrice: string | null;
  freeAd: boolean;
};

export const INITIAL_FORM: WizardForm = {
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
};

export const INITIAL_STATE: WizardState = {
  step: 1,
  userId: null,
  ready: false,
  topupCents: 5_000,
  isIndia: false,
  voiceLanguage: "en-IN",
  writingSince: null,
  error: null,
  busy: false,
  isAdmin: false,
  platform: "youtube",
  testMode: false,
  isInternal: false,
  askWho: null,
  source: "photos",
  youtubeUrl: "",
  country: "",
  videoFile: null,
  secondVideoFile: null,
  ticks: { accuracy: false, media: false },
  rightsAttested: false,
  assets: [],
  selectedAssetIds: [],
  thumbs: {},
  peopleIds: [],
  portrait: null,
  portraitBusy: false,
  teamIds: [],
  uploading: false,
  baPairs: [],
  baAttested: false,
  badgeDraft: EMPTY_BADGES,
  extrasDraft: {},
  customerZipText: "",
  zipsIntoTargeting: true,
  orderAsLink: null,
  neighborOffer: null,
  form: INITIAL_FORM,
  place: null,
  showRating: false,
  categoryChoice: "",
  audienceFilters: {},
  profile: { businessName: "", customCategory: "" },
  newAdPrice: null,
  freeAd: false,
};

type Action =
  | { type: "set"; key: keyof WizardState; value: unknown }
  | { type: "hydrate"; patch: Partial<WizardState> };

function reducer(state: WizardState, action: Action): WizardState {
  if (action.type === "hydrate") return { ...state, ...action.patch };
  const prev = state[action.key];
  const next = typeof action.value === "function" ? (action.value as (p: unknown) => unknown)(prev) : action.value;
  return Object.is(prev, next) ? state : { ...state, [action.key]: next };
}

// ---- autosave ---------------------------------------------------------------

/** What a refresh keeps. Files, photos in progress and every attestation are left out. */
export function draftOf(s: WizardState): Record<string, unknown> {
  return {
    step: s.step,
    topupCents: s.topupCents,
    voiceLanguage: s.voiceLanguage,
    platform: s.platform,
    source: s.source,
    youtubeUrl: s.youtubeUrl,
    country: s.country,
    selectedAssetIds: s.selectedAssetIds,
    peopleIds: s.peopleIds,
    teamIds: s.teamIds,
    // Badges keep their picks but never the "these are true" tick.
    badgeDraft: { ...s.badgeDraft, attested: false },
    extrasDraft: s.extrasDraft,
    customerZipText: s.customerZipText,
    zipsIntoTargeting: s.zipsIntoTargeting,
    orderAsLink: s.orderAsLink,
    neighborOffer: s.neighborOffer,
    form: s.form,
    place: s.place,
    showRating: s.showRating,
    categoryChoice: s.categoryChoice,
    audienceFilters: s.audienceFilters,
  };
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Turns a stored draft into a state patch, ignoring anything of the wrong shape. */
export function patchFromDraft(d: Record<string, unknown>): Partial<WizardState> {
  const p: Partial<WizardState> = {};
  p.step = resumeStep(d);
  if (typeof d.topupCents === "number" && Number.isFinite(d.topupCents)) p.topupCents = d.topupCents;
  if (d.voiceLanguage === "en-IN" || d.voiceLanguage === "hi" || d.voiceLanguage === "te") p.voiceLanguage = d.voiceLanguage;
  if (d.platform === "youtube" || d.platform === "meta" || d.platform === "both") p.platform = d.platform as AdPlatform;
  if (d.source === "photos" || d.source === "video" || d.source === "youtube") p.source = d.source;
  if (typeof d.youtubeUrl === "string") p.youtubeUrl = d.youtubeUrl;
  if (d.country === "" || COUNTRY_CODES.includes(d.country as TargetCountry)) p.country = d.country as TargetCountry | "";
  if (isStrings(d.selectedAssetIds)) p.selectedAssetIds = d.selectedAssetIds;
  if (isStrings(d.peopleIds)) p.peopleIds = d.peopleIds;
  if (isStrings(d.teamIds)) p.teamIds = d.teamIds;
  const b = d.badgeDraft as Partial<BadgeDraft> | undefined;
  if (b && isStrings(b.ids)) {
    p.badgeDraft = {
      ids: b.ids as BadgeDraft["ids"],
      licenseNumber: typeof b.licenseNumber === "string" ? b.licenseNumber : "",
      attested: false,
    };
  }
  if (d.extrasDraft && typeof d.extrasDraft === "object" && !Array.isArray(d.extrasDraft)) {
    p.extrasDraft = d.extrasDraft as CategoryExtras;
  }
  if (typeof d.customerZipText === "string") p.customerZipText = d.customerZipText;
  if (typeof d.zipsIntoTargeting === "boolean") p.zipsIntoTargeting = d.zipsIntoTargeting;
  if (d.orderAsLink === null || typeof d.orderAsLink === "boolean") p.orderAsLink = d.orderAsLink;
  if (d.neighborOffer === null || typeof d.neighborOffer === "string") p.neighborOffer = d.neighborOffer;
  if (d.form && typeof d.form === "object") {
    const f: WizardForm = { ...INITIAL_FORM };
    for (const k of Object.keys(INITIAL_FORM) as (keyof WizardForm)[]) {
      const v = (d.form as Record<string, unknown>)[k];
      if (typeof v === "string") f[k] = v;
    }
    p.form = f;
  }
  const pl = d.place as Partial<PlaceDetails> | null | undefined;
  if (pl && typeof pl.placeId === "string") p.place = pl as PlaceDetails;
  if (typeof d.showRating === "boolean") p.showRating = d.showRating;
  if (typeof d.categoryChoice === "string") p.categoryChoice = d.categoryChoice;
  if (d.audienceFilters && typeof d.audienceFilters === "object" && !Array.isArray(d.audienceFilters)) {
    p.audienceFilters = d.audienceFilters as AudienceFilters;
  }
  return p;
}

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

// ---- the provider hook ------------------------------------------------------

type Setter<K extends keyof WizardState> = Dispatch<SetStateAction<WizardState[K]>>;

export function useWizardValue() {
  const router = useRouter();
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  // "How long should your ad run?" Always on: the stop-date option was
  // removed (owner, 2026-11-19).
  const runDays: RunDays = null;

  const s = useCallback(
    <K extends keyof WizardState>(key: K): Setter<K> =>
      (value) => dispatch({ type: "set", key, value }),
    [],
  );
  const setters = useMemo(
    () => ({
      setStep: s("step"),
      setTopupCents: s("topupCents"),
      setIsIndia: s("isIndia"),
      setVoiceLanguage: s("voiceLanguage"),
      setWritingSince: s("writingSince"),
      setError: s("error"),
      setBusy: s("busy"),
      setIsAdmin: s("isAdmin"),
      setPlatform: s("platform"),
      setTestMode: s("testMode"),
      setIsInternal: s("isInternal"),
      setAskWho: s("askWho"),
      setSource: s("source"),
      setYoutubeUrl: s("youtubeUrl"),
      setCountry: s("country"),
      setVideoFile: s("videoFile"),
      setSecondVideoFile: s("secondVideoFile"),
      setTicks: s("ticks"),
      setRightsAttested: s("rightsAttested"),
      setAssets: s("assets"),
      setSelectedAssetIds: s("selectedAssetIds"),
      setThumbs: s("thumbs"),
      setPeopleIds: s("peopleIds"),
      setPortrait: s("portrait"),
      setPortraitBusy: s("portraitBusy"),
      setTeamIds: s("teamIds"),
      setUploading: s("uploading"),
      setBaPairs: s("baPairs"),
      setBaAttested: s("baAttested"),
      setBadgeDraft: s("badgeDraft"),
      setExtrasDraft: s("extrasDraft"),
      setCustomerZipText: s("customerZipText"),
      setZipsIntoTargeting: s("zipsIntoTargeting"),
      setOrderAsLink: s("orderAsLink"),
      setNeighborOffer: s("neighborOffer"),
      setForm: s("form"),
      setPlace: s("place"),
      setShowRating: s("showRating"),
      setCategoryChoice: s("categoryChoice"),
      setAudienceFilters: s("audienceFilters"),
      setProfile: s("profile"),
      setNewAdPrice: s("newAdPrice"),
      setFreeAd: s("freeAd"),
    }),
    [s],
  );
  const {
    setIsIndia,
    setWritingSince,
    setError,
    setBusy,
    setIsAdmin,
    setTestMode,
    setIsInternal,
    setAskWho,
    setAssets,
    setThumbs,
    setSelectedAssetIds,
    setPeopleIds,
    setTeamIds,
    setUploading,
    setPortrait,
    setPortraitBusy,
    setForm,
    setPlace,
    setShowRating,
    setCategoryChoice,
    setProfile,
    setNewAdPrice,
    setFreeAd,
  } = setters;

  // TODO(play-billing): in the Android app the wizard saves the campaign but
  // never starts the $10 checkout; they pay for the ad on the website.
  const inApp = useInAndroidApp();

  const {
    form,
    categoryChoice,
    source,
    selectedAssetIds,
    badgeDraft,
    extrasDraft,
    customerZipText,
    zipsIntoTargeting,
    orderAsLink,
    baPairs,
    baAttested,
    isAdmin,
    isInternal,
    isIndia,
  } = state;
  const canOwnVideo = isAdmin || isInternal;
  // Either kind of finished video: AdVault makes nothing for this campaign.
  const useVideo = source !== "photos";
  const useYoutube = source === "youtube";
  const attestation = attestationOf(state.ticks);
  // Must match api/src/lib/uploads/policy.ts.
  const videoLimits = isAdmin ? { minSeconds: 5, maxSeconds: 180 } : { minSeconds: 6, maxSeconds: 60 };
  const aspectRatios: ("16:9" | "9:16")[] = FORMATS.map((f) => f.value);

  // Prefill from the profile so an advertiser who filled this in at signup
  // does not type it again; apply a saved draft first, so it wins over the
  // profile (which only fills what is still empty).
  useEffect(() => {
    getMe()
      .then((me) => {
        const draft = loadDraft(sessionStore(), me.id);
        dispatch({
          type: "hydrate",
          patch: { userId: me.id, ...(draft ? patchFromDraft(draft) : {}) },
        });
        setIsAdmin(actsAsAdmin(me));
        if (me.region === "IN") {
          setIsIndia(true);
          // Only while still on the USD default, so a restored draft keeps its figure.
          setForm((f) => ({
            ...f,
            dailyBudget: f.dailyBudget === INITIAL_FORM.dailyBudget ? String(INDIA_MIN_DAILY_BUDGET_INR) : f.dailyBudget,
          }));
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
        dispatch({ type: "set", key: "ready", value: true });
      })
      .catch(() => dispatch({ type: "set", key: "ready", value: true }));

    listAssets()
      .then((list) => {
        setAssets(list);
        // A restored draft may name photos that are gone: drop them.
        const have = new Set(list.map((a) => a.id));
        setSelectedAssetIds((ids) => ids.filter((id) => have.has(id)));
        setPeopleIds((ids) => ids.filter((id) => have.has(id)));
        setTeamIds((ids) => ids.filter((id) => have.has(id)));
      })
      .catch(() => undefined);
    getNewAdQuote()
      .then((q) => {
        setNewAdPrice(q.required ? (q.display ?? null) : null);
        setFreeAd(!!q.required && !!q.freeLaunchOffer);
      })
      .catch(() => undefined);
  }, [
    setAssets,
    setAskWho,
    setCategoryChoice,
    setFreeAd,
    setForm,
    setIsAdmin,
    setIsIndia,
    setIsInternal,
    setNewAdPrice,
    setPeopleIds,
    setProfile,
    setSelectedAssetIds,
    setTeamIds,
    setTestMode,
  ]);

  // Thumbnails are short-lived presigned URLs fetched one per asset. Kept in
  // state rather than rendered straight from the key because the key is not a
  // URL — the bucket is private and has no public domain attached, by design.
  const { assets, thumbs } = state;
  useEffect(() => {
    for (const asset of assets) {
      if (thumbs[asset.id]) continue;
      assetDownloadUrl(asset.r2Key)
        .then(({ url }) => setThumbs((t) => ({ ...t, [asset.id]: url })))
        .catch(() => undefined);
    }
  }, [assets, thumbs, setThumbs]);

  // Autosave (non-file state only) once the saved draft has been applied.
  useEffect(() => {
    if (!state.ready || !state.userId) return;
    saveDraft(sessionStore(), state.userId, draftOf(state));
  }, [state]);

  const setField = (k: keyof WizardForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));
  const fill = (k: keyof WizardForm) => (text: string) => setForm((f) => ({ ...f, [k]: text }));

  const fillFromPlace = useCallback(
    (d: PlaceDetails) => {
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
    },
    [setPlace, setShowRating, setCategoryChoice, setForm],
  );

  // A business picked on the landing page: look it up now that we are signed
  // in and fill FindOnGoogle, once (after any saved draft has been applied).
  // Quietly skipped on any failure.
  const pendingDone = useRef(false);
  useEffect(() => {
    if (!state.ready || pendingDone.current) return;
    pendingDone.current = true;
    const p = readPendingPlace();
    if (!p) return;
    clearPendingPlace();
    getPlaceDetails(p.placeId)
      .then(fillFromPlace)
      .catch(() => undefined);
  }, [state.ready, fillFromPlace]);

  // ---- derived ----
  const { zipCodes, invalidZips, mixedCountries } = parseZipInput(form.zipInput);
  // The category actually saved: a preset, or the free text behind "Other".
  const category = categoryChoice === "Other" ? form.businessCategory.trim() : categoryChoice;
  // US housing ads (Google policy): no ZIPs, no age/gender/family filters —
  // a radius around the listing instead. The API enforces the same rule.
  const housing = isHousingCategory(category);
  // Only accounts that may use it, and never for real estate (radius only).
  const wholeCountry = canOwnVideo && !housing && state.country !== "" ? state.country : null;
  const addressValid = isAddressValid(form);
  const { isListing, isSold, isHome, ohAny, ohValid, bedsValid, bathsValid, realtyValid } = realtyFlags(form, housing);
  const budgetCents = parseDollarsToCents(form.dailyBudget);
  const budgetOutOfRange = isBudgetOutOfRange(budgetCents, {
    isIndia,
    minCents: MIN_DAILY_BUDGET_CENTS,
    maxCents: MAX_DAILY_BUDGET_CENTS,
    indiaMin: INDIA_MIN_DAILY_BUDGET_INR,
    indiaMax: INDIA_MAX_DAILY_BUDGET_INR,
  });

  // A phone or tablet (touch-first screen): offer "Take photo" beside the picker.
  // False on the server and during hydration, so the markup matches.
  const hasCamera = useSyncExternalStore(
    noopSubscribe,
    () => window.matchMedia("(pointer: coarse)").matches,
    () => false,
  );

  const showBeforeAfter = !useVideo && beforeAfterAllowed(category);

  // "Make your ad stronger": badges and category extras, only what applies to
  // this category (lib/categories). Skipped for an uploaded video.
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
  const targetZipsError = targetZipsProblem({ addCustomerZips, extrasError: Boolean(extrasError), targetZips })
    ? "Together with the ZIP codes you entered for where it runs, that is more than 50, or a mix of US ZIP and Indian PIN codes."
    : null;
  const extrasReady = !badgeProblem && !extrasError && !targetZipsError;
  const showExtras = badgeOpts.length > 0 || extrasAvail.length > 0;
  const beforeAfterReady = isBeforeAfterReady({
    show: showBeforeAfter,
    hasHalfPair: hasHalfPair(baPairs),
    completePairCount: completePairs(baPairs).length,
    attested: baAttested,
  });

  const canAdvanceFrom1 = canAdvanceFromBusiness({
    form,
    category,
    housing,
    addressValid,
    realtyValid,
    claimBlocked: hasBlockedClaim(category, form.offerDetails),
  });
  const canAdvanceFrom2 = canAdvanceFromCreative({
    useVideo,
    hasVideoFile: useYoutube ? isYoutubeLink(state.youtubeUrl) : state.videoFile !== null,
    rightsAttested: state.rightsAttested,
    selectedPhotoCount: selectedAssetIds.length,
    beforeAfterReady,
    extrasInvalid: Boolean(badgeProblem || extrasError),
  });
  const canAdvanceFrom3 = canAdvanceFromReach({
    housing,
    wholeCountry: wholeCountry !== null,
    zipCodes,
    invalidZips,
    mixedCountries,
    budgetCents,
    budgetOutOfRange,
    targetZipsError,
  });

  // ---- handlers ----
  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    track("wizard_upload_started");
    try {
      for (const file of files) {
        const asset = await uploadAsset(file, "photo");
        setAssets((a) => [asset, ...a]);
        setSelectedAssetIds((sel) => (sel.length < MAX_PHOTOS ? [...sel, asset.id] : sel));
      }
    } catch {
      track("wizard_upload_failed");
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
    setSelectedAssetIds((sel) =>
      sel.includes(id) ? sel.filter((x) => x !== id) : sel.length < MAX_PHOTOS ? [...sel, id] : sel,
    );
  }

  async function onTeamUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    track("wizard_upload_started");
    try {
      for (const file of files) {
        const asset = await uploadAsset(file, "photo");
        setAssets((a) => [asset, ...a]);
        setTeamIds((t) => [...t, asset.id]);
        setPeopleIds((p) => [...p, asset.id]);
        setSelectedAssetIds((sel) => (sel.length < MAX_PHOTOS ? [...sel, asset.id] : sel));
      }
    } catch {
      track("wizard_upload_failed");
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
    track("wizard_upload_started");
    try {
      const asset = await uploadAsset(file, "photo");
      setPortrait({ id: asset.id, url: URL.createObjectURL(file) });
    } catch {
      track("wizard_upload_failed");
      setError("Photo upload failed. Check your connection and try again.");
    } finally {
      setPortraitBusy(false);
      e.target.value = "";
    }
  }

  // What the ad is made from: the chosen photos in order, then the agent's
  // photo (real estate) last, at most MAX_PHOTOS in all.
  function adChoices() {
    const agent = housing && state.portrait ? state.portrait.id : null;
    const photos = selectedAssetIds.filter((id) => id !== agent).slice(0, agent ? MAX_PHOTOS - 1 : MAX_PHOTOS);
    const assetIds = agent ? [...photos, agent] : photos;
    return {
      assetIds,
      aspectRatios,
      peopleAssetIds: state.peopleIds.filter((id) => assetIds.includes(id)),
      portraitAssetId: agent,
    };
  }

  async function onFinish() {
    track("wizard_launch_clicked");
    if (!attestation) {
      track("wizard_validation_blocked", { step: 4, props: { field: "attestation" } });
      setError("Tick both boxes to confirm your ad is truthful and that you have the rights to your photos and videos.");
      return;
    }
    setBusy(true);
    setError(null);

    const dailyBudgetCents = parseDollarsToCents(form.dailyBudget);
    if (!dailyBudgetCents) {
      track("wizard_validation_blocked", { step: 4, props: { field: "daily_budget" } });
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
        targetZipCodes: housing || wholeCountry ? [] : targetZips,
        ...(wholeCountry ? { targetCountries: [wholeCountry] } : {}),
        badges: badgeDraft.ids.length > 0 ? { ...badgeSel, attested: badgeDraft.attested } : null,
        categoryExtras: Object.keys(extrasToSave).length > 0 ? extrasToSave : null,
        beforeAfter: pairs.length > 0 ? { pairs, attested: baAttested } : null,
        googlePlaceId: state.place?.placeId ?? null,
        showGoogleRating: Boolean(state.place?.ratingEligible && state.showRating),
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
        ...(isIndia ? { currencyCode: "INR" as const, voiceLanguage: state.voiceLanguage } : {}),
        runDays,
        audienceFilters: filtersForSave(state.audienceFilters, housing),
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

      // The campaign exists: the saved draft has done its job.
      clearDraft(sessionStore(), state.userId);

      try {
        sessionStorage.setItem(wizardTopupKey(campaign.id), String(state.topupCents));
      } catch {
        /* storage blocked: the card falls back to its default */
      }

      // 202 — the API writes the scripts and queues the renders, then returns.
      // Encoding takes ~30s per creative, so the campaign page polls rather
      // than this request blocking on ffmpeg.
      if (useYoutube) {
        try {
          await linkYoutubeVideo(campaign.id, state.youtubeUrl.trim(), attestation!);
        } catch (err) {
          track("wizard_launch_failed", { props: { code: "youtube_link_failed" } });
          const why = err instanceof ApiError && err.detail ? err.detail : "We couldn't add the YouTube video.";
          // The campaign exists; its page has the same box to try again.
          setError(`The campaign was created, but the video was not added. ${why} Opening the campaign…`);
          setTimeout(() => router.push(`/dashboard/campaigns/${campaign.id}`), 4000);
          return;
        }
      } else if (useVideo && state.videoFile) {
        // The upload replaces generation entirely: generating as well would put
        // AdVault-made videos into the same ad as the uploaded one.
        try {
          const first = await uploadCreativeVideo(campaign.id, state.videoFile, videoLimits, attestation!);
          if (state.secondVideoFile) {
            const other = first.aspectRatio === "9:16" ? "16:9" : "9:16";
            await uploadCreativeVideo(campaign.id, state.secondVideoFile, videoLimits, attestation!, other);
          }
        } catch (err) {
          const code = err instanceof ApiError ? err.code : err instanceof Error ? err.message : "error";
          track("wizard_upload_failed");
          track("wizard_launch_failed", { props: { code: "video_upload_failed" } });
          // The campaign exists; send them to it, where the upload card retries.
          setError(`The campaign was created, but the video upload failed (${code}). Opening the campaign so you can upload it again…`);
          setTimeout(() => router.push(`/dashboard/campaigns/${campaign.id}`), 2500);
          return;
        }
      } else if (state.newAdPrice && !state.freeAd && inApp) {
        // Android app: the campaign is saved; the ad is paid for on the website.
      } else if (state.newAdPrice) {
        // Pay first; the campaign page makes the ad once the payment lands.
        const { checkout } = await orderNewAd(campaign.id, { ...adChoices(), attestation: attestation! });
        if (checkout.redirectUrl) {
          track("wizard_launch_succeeded");
          window.location.assign(checkout.redirectUrl);
          return;
        }
      } else {
        setWritingSince(startedNow());
        await generateCreatives(campaign.id, { ...adChoices(), attestation: attestation! });
      }
      track("wizard_launch_succeeded");
      router.push(`/dashboard/campaigns/${campaign.id}${state.platform !== "youtube" ? `?platform=${state.platform}` : ""}`);
    } catch (err) {
      track("wizard_launch_failed", { props: { code: errorCode(err) } });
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

  return {
    ...state,
    ...setters,
    // derived
    canOwnVideo,
    useVideo,
    useYoutube,
    wholeCountry,
    attestation,
    videoLimits,
    aspectRatios,
    zipCodes,
    invalidZips,
    mixedCountries,
    category,
    housing,
    addressValid,
    isListing,
    isSold,
    isHome,
    ohAny,
    ohValid,
    bedsValid,
    bathsValid,
    realtyValid,
    budgetCents,
    budgetOutOfRange,
    hasCamera,
    showBeforeAfter,
    badgeOpts,
    extrasAvail,
    badgeProblem,
    customerZips,
    extrasToSave,
    extrasError,
    useOrderAsLink,
    targetZips,
    targetZipsError,
    extrasReady,
    showExtras,
    beforeAfterReady,
    canAdvanceFrom1,
    canAdvanceFrom2,
    canAdvanceFrom3,
    // handlers
    setField,
    fill,
    fillFromPlace,
    onUpload,
    toggleAsset,
    onTeamUpload,
    onPortrait,
    onFinish,
    inApp,
  };
}

export type Wizard = ReturnType<typeof useWizardValue>;

const WizardContext = createContext<Wizard | null>(null);

export function WizardProvider({ children }: { children: React.ReactNode }) {
  const value = useWizardValue();
  return <WizardContext.Provider value={value}>{children}</WizardContext.Provider>;
}

export function useWizard(): Wizard {
  const w = useContext(WizardContext);
  if (!w) throw new Error("useWizard must be used inside WizardProvider");
  return w;
}
