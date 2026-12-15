// Pure: what the campaign card shows about a Meta ad, from our own state plus
// what Meta last told the hourly sync. No db, no fetch.

export type MetaDisplayState =
  | "not_started"
  | "pending_approval"
  | "approval_rejected"
  | "approved_setting_up"
  | "waiting_review"
  | "live"
  | "paused"
  | "rejected"
  | "account_problem"
  | "failed";

export type MetaDisplay = { state: MetaDisplayState; label: string; reason: string | null };

export type DisplayInput = {
  approvalStatus: string | null;
  approvalReason: string | null;
  metaStatus: string | null; // drafting | paused | live | failed | null
  effectiveStatus: string | null; // Meta's effective_status
  reviewFeedback: string | null;
  metaError: string | null;
  /** Pool account status when the ad's account is in the pool. */
  accountStatus: "active" | "paused" | "disabled" | null;
};

const WAITING = new Set(["PENDING_REVIEW", "IN_PROCESS", "PREAPPROVED"]);
const REJECTED = new Set(["DISAPPROVED", "WITH_ISSUES"]);
const ACCOUNT = new Set(["PENDING_BILLING_INFO", "ACCOUNT_DISABLED"]);
const PAUSED = new Set(["PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "ARCHIVED", "DELETED"]);

export const DEFAULT_REJECTION_REASON =
  "Meta did not approve this ad. Check the wording and the website, change it and send it again.";

export function metaDisplay(i: DisplayInput): MetaDisplay {
  const onMeta = i.metaStatus !== null;
  if (onMeta && (i.accountStatus === "paused" || i.accountStatus === "disabled")) {
    return {
      state: "account_problem",
      label: "Account problem",
      reason: `The ad account this ad runs in is ${i.accountStatus}. An AdVault admin needs to look at it.`,
    };
  }
  if (!onMeta) {
    if (i.approvalStatus === "pending_approval") return { state: "pending_approval", label: "Waiting for approval", reason: null };
    if (i.approvalStatus === "rejected") {
      return { state: "approval_rejected", label: "Not approved", reason: i.approvalReason ?? "An AdVault admin did not approve this ad." };
    }
    if (i.approvalStatus === "approved") return { state: "approved_setting_up", label: "Approved, being set up", reason: null };
    return { state: "not_started", label: "Not on Facebook & Instagram", reason: null };
  }
  if (i.metaStatus === "failed") return { state: "failed", label: "Could not be set up", reason: i.metaError };
  const eff = (i.effectiveStatus ?? "").toUpperCase();
  if (REJECTED.has(eff)) return { state: "rejected", label: "Rejected by Meta", reason: i.reviewFeedback || DEFAULT_REJECTION_REASON };
  if (ACCOUNT.has(eff)) {
    return {
      state: "account_problem",
      label: "Account problem",
      reason: "There is a problem with the ad account or its payment method. An AdVault admin needs to fix it.",
    };
  }
  if (i.metaStatus === "live") {
    if (WAITING.has(eff)) return { state: "waiting_review", label: "Waiting for Meta's review", reason: null };
    if (PAUSED.has(eff)) return { state: "paused", label: "Paused", reason: null };
    return { state: "live", label: "Live", reason: null };
  }
  if (i.metaStatus === "paused") return { state: "paused", label: "Paused", reason: null };
  return { state: "waiting_review", label: "Being set up", reason: null };
}

type FeedbackShape = Record<string, unknown>;

/**
 * Meta's `ad_review_feedback` (`{global: {"<reason>": "<detail>"}}`, or per
 * placement) and `issues_info` (`[{error_summary, error_message}]`) -> one
 * plain sentence for the owner. Only text Meta wrote about the ad's content;
 * truncated, never raw JSON.
 */
export function reviewReasonFrom(feedback: unknown, issues: unknown): string | null {
  const parts: string[] = [];
  if (Array.isArray(issues)) {
    for (const it of issues as FeedbackShape[]) {
      const s = typeof it.error_summary === "string" ? it.error_summary : typeof it.error_message === "string" ? it.error_message : "";
      if (s.trim()) parts.push(s.trim());
    }
  }
  if (feedback && typeof feedback === "object") {
    for (const group of Object.values(feedback as FeedbackShape)) {
      if (group && typeof group === "object") {
        for (const k of Object.keys(group as FeedbackShape)) if (k.trim()) parts.push(k.trim());
      }
    }
  }
  const uniq = [...new Set(parts)].slice(0, 3);
  if (uniq.length === 0) return null;
  return uniq.join(" ").replace(/\s+/g, " ").slice(0, 400);
}
