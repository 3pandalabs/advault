import { isHousingCategory } from "../audience/policy.js";
import type { MetaAdsMode } from "./env.js";

// Pure rules for who may use Meta ads and what they may advertise. No db, no
// fetch. Nothing here ever lets an ordinary customer account through.

export type OwnerTier = "admin" | "internal" | "customer";

export function metaOwnerTier(owner: { role: string; isInternal: boolean }): OwnerTier {
  if (owner.role === "admin") return "admin";
  if (owner.isInternal) return "internal";
  return "customer";
}

export type CallerFacts = {
  role: string;
  isInternal: boolean;
  testAsCustomer: boolean;
  deleted: boolean;
};

/**
 * Who may use the Meta routes at all. An admin (not testing as a customer)
 * always; an internal non-admin only while META_ADS_MODE=internal; every other
 * account never, whatever the mode.
 */
export function metaCallerDecision(mode: MetaAdsMode, c: CallerFacts | null): { allowed: boolean; admin: boolean } {
  if (!c || c.deleted) return { allowed: false, admin: false };
  if (c.role === "admin" && !c.testAsCustomer) return { allowed: true, admin: true };
  if (mode === "internal" && c.isInternal && c.role !== "admin") return { allowed: true, admin: false };
  return { allowed: false, admin: false };
}

export type SpecialCategory = "HOUSING" | "CREDIT" | "EMPLOYMENT" | "SOCIAL_ISSUES";

// HOUSING: audience/policy.isHousingCategory (it also covers mortgages).
const CREDIT = /\b(loans?|lending|lenders?|credit|payday|debt\s+(relief|consolidation)|financing)\b/i;
const EMPLOYMENT = /\b(jobs?|hiring|recruit\w*|staffing|employment|careers?)\b/i;
const SOCIAL = /\b(politic\w*|election|ballot|lobby\w*|advocacy|campaign\s+for\s+office|social\s+issues?)\b/i;

export function detectSpecialCategories(category: string | null | undefined): SpecialCategory[] {
  const c = category ?? "";
  const out: SpecialCategory[] = [];
  if (isHousingCategory(c)) out.push("HOUSING");
  if (CREDIT.test(c) && !out.includes("HOUSING")) out.push("CREDIT");
  if (EMPLOYMENT.test(c)) out.push("EMPLOYMENT");
  if (SOCIAL.test(c)) out.push("SOCIAL_ISSUES");
  return out;
}

export type CategoryPolicy =
  | { ok: true; categories: SpecialCategory[] }
  | { ok: false; code: "meta_not_available" | "category_not_available"; detail: string };

export const NOT_AVAILABLE_YET =
  "Ads for credit, jobs and social issues or politics are not available yet on Facebook & Instagram.";

/**
 * Special ad categories.
 * - customer accounts: nothing at all.
 * - admin and internal accounts: HOUSING as before (its own targeting rules
 *   live in plan.ts); CREDIT, EMPLOYMENT and SOCIAL_ISSUES are blocked for
 *   everyone with a plain "not available yet".
 */
export function categoryPolicy(tier: OwnerTier, businessCategory: string | null | undefined): CategoryPolicy {
  if (tier === "customer") {
    return { ok: false, code: "meta_not_available", detail: "Facebook & Instagram ads are not available for this account yet." };
  }
  const categories = detectSpecialCategories(businessCategory);
  if (categories.some((c) => c !== "HOUSING")) {
    return { ok: false, code: "category_not_available", detail: NOT_AVAILABLE_YET };
  }
  return { ok: true, categories };
}

export type BudgetLimits = { minCents: number; maxCents: number };

export const DEFAULT_MIN_DAILY_BUDGET_CENTS = 500;
export const DEFAULT_MAX_DAILY_BUDGET_CENTS = 5000;
export const DEFAULT_ACCOUNT_DAILY_CAP_CENTS = 20000;

function intEnv(v: string | undefined, fallback: number): number {
  const n = Number.parseInt((v ?? "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Per-campaign daily budget limits (env, safe defaults). Max never below min. */
export function metaBudgetLimits(env: Record<string, string | undefined> = process.env): BudgetLimits {
  const minCents = intEnv(env.META_ADS_MIN_DAILY_BUDGET_CENTS, DEFAULT_MIN_DAILY_BUDGET_CENTS);
  const maxCents = Math.max(minCents, intEnv(env.META_ADS_MAX_DAILY_BUDGET_CENTS, DEFAULT_MAX_DAILY_BUDGET_CENTS));
  return { minCents, maxCents };
}

/** Default daily cap for an account added without one, and for the env account. */
export function defaultAccountCapCents(env: Record<string, string | undefined> = process.env): number {
  return intEnv(env.META_ADS_ACCOUNT_DAILY_CAP_CENTS, DEFAULT_ACCOUNT_DAILY_CAP_CENTS);
}

/** Add "Ad made with AdVault" to the primary text (META_ADS_BRANDING_LINE, default on). */
export function brandingLineEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.META_ADS_BRANDING_LINE ?? "").trim().toLowerCase();
  return !(v === "off" || v === "0" || v === "false" || v === "no");
}
