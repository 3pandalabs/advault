import { INDIA_MAX_DAILY_BUDGET_PAISE, indiaMinDailyBudgetPaise } from "./env.js";

// INR daily budgets for the India pilot. Money is integer paise throughout.

const DAYS_PER_MONTH = 30.4;

export type IndiaBudgetCheck =
  | { ok: true }
  | { ok: false; error: "budget_below_minimum" | "budget_above_maximum"; minDailyBudgetMinor: number; currencyCode: "INR"; detail: string };

export const formatInr = (paise: number): string =>
  `Rs ${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: paise % 100 === 0 ? 0 : 2 })}`;

/** Monthly equivalent of a daily budget (x 30.4, rounded to the paisa). */
export function monthlyEquivalentPaise(dailyPaise: number): number {
  return Math.round(dailyPaise * DAYS_PER_MONTH);
}

export function checkIndiaDailyBudget(dailyPaise: number, minPaise = indiaMinDailyBudgetPaise()): IndiaBudgetCheck {
  if (!Number.isInteger(dailyPaise) || dailyPaise < minPaise) {
    return {
      ok: false,
      error: "budget_below_minimum",
      minDailyBudgetMinor: minPaise,
      currencyCode: "INR",
      detail: `The India pilot needs at least ${formatInr(minPaise)} a day (about ${formatInr(monthlyEquivalentPaise(minPaise))} a month). Raise your daily budget to continue.`,
    };
  }
  if (dailyPaise > INDIA_MAX_DAILY_BUDGET_PAISE) {
    return {
      ok: false,
      error: "budget_above_maximum",
      minDailyBudgetMinor: minPaise,
      currencyCode: "INR",
      detail: `The most for one ad is ${formatInr(INDIA_MAX_DAILY_BUDGET_PAISE)} a day.`,
    };
  }
  return { ok: true };
}
