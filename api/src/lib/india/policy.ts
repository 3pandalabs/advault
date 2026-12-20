import type { IndiaPilotMode } from "./env.js";

// Pure rules for the India pilot. No db, no fetch.

export type Region = "US" | "IN";

export function isRegion(v: unknown): v is Region {
  return v === "US" || v === "IN";
}

/** Anything unknown is the US site: the default for every existing row. */
export function regionOf(v: string | null | undefined): Region {
  return v === "IN" ? "IN" : "US";
}

export const isIndiaRegion = (v: string | null | undefined): boolean => regionOf(v) === "IN";

export type IndiaCallerFacts = { role: string; testAsCustomer: boolean; deleted: boolean; testOwnerId?: string | null };

/**
 * Who may use the India pilot surfaces (the /in/ preview, the INR flow): an
 * admin (including one acting as a customer, "actsAsAdmin") or an admin's own
 * test customer (users.test_owner_id set: the admin switches into it to walk
 * the India flow), while the mode is "admin". Everyone else, in any mode,
 * never. Mode "off" allows nobody.
 */
export function indiaCallerAllowed(mode: IndiaPilotMode, c: IndiaCallerFacts | null): boolean {
  if (mode === "off" || !c || c.deleted) return false;
  return c.role === "admin" || (c.testOwnerId != null && c.testOwnerId !== "");
}

/**
 * The region a NEW sign-up gets. Fixed at signup from the page they signed up
 * on, then never changed by location. In admin mode the public cannot sign up
 * as IN (the /in/ pages are admin-only), so a requested IN is refused with
 * "india_pilot_not_open" rather than quietly downgraded, so a future public
 * mode is a one-line change here. Mode off: the request is ignored (US), so
 * nothing changes for the live site.
 */
export type SignupRegionDecision = { ok: true; region: Region } | { ok: false; error: "india_pilot_not_open" };

export function signupRegion(mode: IndiaPilotMode, requested: unknown): SignupRegionDecision {
  if (requested !== "IN") return { ok: true, region: "US" };
  if (mode === "off") return { ok: true, region: "US" };
  return { ok: false, error: "india_pilot_not_open" };
}

/**
 * Billing for an IN account: ALWAYS the advertiser's own Google card
 * ("customer"). Never "platform" (ad budget never passes through us in India).
 */
export function offeredModesForRegion(
  region: Region,
  offered: { platform: boolean; customer: boolean },
): { platform: boolean; customer: boolean } {
  return region === "IN" ? { platform: false, customer: true } : offered;
}

/** AdVault takes no money from an IN account during the pilot: not a fee, not a top-up, not a plan. */
export function advaultMayCharge(region: string | null | undefined): boolean {
  return !isIndiaRegion(region);
}

export class IndiaNoChargeError extends Error {
  readonly code = "india_pilot_no_charge";
  /** Fastify turns this into a 403 even without a route-level catch. */
  readonly statusCode = 403;
  constructor() {
    super("AdVault does not charge anything during the India pilot. Your ad budget is paid to Google directly.");
  }
}
