// The money lock for our own ads. Pure rules; the database side is index.ts.
//
// An ad that 3PandaLabs pays for (an internal account, or a creator ad: whole
// country or a video linked from YouTube) needs an admin's OK on ONE exact
// total before it can launch: daily budget x days. Google then gets that same
// total as the budget of the whole campaign (LaunchPlan.totalBudgetCents), so
// the cap is held by Google, not by an hourly job of ours. Changing the daily
// budget or the days after the OK makes the total different, and the OK no
// longer counts.

export type SpendApprovalStatus = "pending" | "approved" | "rejected";

export type SpendApprovalView = {
  dailyBudgetCents: number;
  runDays: number | null;
  spendApprovalStatus: string | null;
  spendApprovalTotalMinor: number | null;
  spendApprovalRunDays: number | null;
};

/** Which campaigns are locked. Asking for approval on any other one opts it in. */
export function needsSpendApproval(c: {
  ownerInternal: boolean;
  targetCountries: readonly string[] | null;
  hasLinkedVideo: boolean;
  spendApprovalStatus: string | null;
}): boolean {
  return c.ownerInternal || (c.targetCountries?.length ?? 0) > 0 || c.hasLinkedVideo || c.spendApprovalStatus !== null;
}

/** The most the ad can spend, or null while it has no end. */
export function spendTotalMinor(c: { dailyBudgetCents: number; runDays: number | null }): number | null {
  return c.runDays ? c.dailyBudgetCents * c.runDays : null;
}

export type SpendLockError =
  | "run_length_required"
  | "spend_approval_required"
  | "spend_approval_pending"
  | "spend_approval_rejected"
  | "spend_total_changed";

export const SPEND_LOCK_DETAIL: Record<SpendLockError, string> = {
  run_length_required: "Choose how long this ad runs, 1 or 2 weeks. It needs a fixed total.",
  spend_approval_required: "An AdVault admin has to approve this ad's total before it can start.",
  spend_approval_pending: "This ad's total is waiting for an AdVault admin.",
  spend_approval_rejected: "An AdVault admin did not approve this ad's total. Change it and ask again.",
  spend_total_changed: "The budget or the number of days changed after the total was approved. Ask for approval again.",
};

/** May this locked campaign launch, and with what total? */
export function spendLock(c: SpendApprovalView): { ok: true; totalMinor: number } | { ok: false; error: SpendLockError } {
  const totalMinor = spendTotalMinor(c);
  if (totalMinor === null) return { ok: false, error: "run_length_required" };
  if (c.spendApprovalStatus === null) return { ok: false, error: "spend_approval_required" };
  const same = c.spendApprovalTotalMinor === totalMinor && c.spendApprovalRunDays === c.runDays;
  if (!same) return { ok: false, error: "spend_total_changed" };
  if (c.spendApprovalStatus === "approved") return { ok: true, totalMinor };
  return { ok: false, error: c.spendApprovalStatus === "pending" ? "spend_approval_pending" : "spend_approval_rejected" };
}

/**
 * Today's date in the ad account's time zone. The run must not be a day longer
 * than approved, and Google refuses a total under its minimum x days: at 9 pm
 * in New York the UTC date is already tomorrow.
 */
export function todayIn(timeZone: string | null | undefined, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
