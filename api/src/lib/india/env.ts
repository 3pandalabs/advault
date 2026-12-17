// India pilot, step 1 (2026-12-16). ADMIN-ONLY preview, modeled on
// lib/metaAds/env.ts (META_ADS_MODE).
//
// Everything reads process.env at call time, never at import, so a test (or a
// Coolify env change + restart) is the only thing that flips it.
//
//   INDIA_PILOT_MODE              off (default) | admin (admins only)
//   INDIA_MIN_DAILY_BUDGET_INR    whole rupees per day, default 150 (ASSUMPTION:
//                                 Google's real Demand Gen floor in INR may be
//                                 higher; launch maps Google's own refusal back)
//
// With mode=off nothing changes anywhere: no route answers, no account can be
// region IN, and the web app renders exactly the US site.

export type IndiaPilotMode = "off" | "admin";

export function indiaPilotMode(): IndiaPilotMode {
  const v = (process.env.INDIA_PILOT_MODE ?? "").trim().toLowerCase();
  return v === "admin" ? "admin" : "off";
}

export function isIndiaPilotEnabled(): boolean {
  return indiaPilotMode() !== "off";
}

/** Default floor, whole rupees per day. The ONE place to change it. */
export const DEFAULT_INDIA_MIN_DAILY_BUDGET_INR = 150;

/** Highest daily budget in paise a campaign may have for INR accounts (Rs 5,000). */
export const INDIA_MAX_DAILY_BUDGET_PAISE = 500_000;

export function indiaMinDailyBudgetInr(): number {
  const raw = Number((process.env.INDIA_MIN_DAILY_BUDGET_INR ?? "").trim());
  return Number.isInteger(raw) && raw >= 1 && raw <= 5000 ? raw : DEFAULT_INDIA_MIN_DAILY_BUDGET_INR;
}

/** The floor in paise (minor units; money is never a float in this codebase). */
export function indiaMinDailyBudgetPaise(): number {
  return indiaMinDailyBudgetInr() * 100;
}
