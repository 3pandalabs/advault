import { reviewTransition, type ReviewDecision } from "../uploads/review.js";

// The internal-account approval step for Meta ads. It deliberately reuses the
// upload-review state machine (lib/uploads/review.ts: pending -> approved |
// rejected, reject needs a reason, a decided request is final) so there is one
// approval mechanism in AdVault. Pure, no db.

export type MetaApprovalStatus = "pending_approval" | "approved" | "rejected";

export type RequestTransition =
  | { ok: true; next: "pending_approval" }
  | { ok: false; error: "already_pending" | "already_approved" | "already_on_meta" };

/**
 * A viewer may send for approval when nothing was sent yet, or after a
 * rejection (they fix it and send again). Not while pending, not once approved,
 * and not when the ad is already on Meta.
 */
export function requestTransition(current: MetaApprovalStatus | null, onMeta: boolean): RequestTransition {
  if (onMeta) return { ok: false, error: "already_on_meta" };
  if (current === "pending_approval") return { ok: false, error: "already_pending" };
  if (current === "approved") return { ok: false, error: "already_approved" };
  return { ok: true, next: "pending_approval" };
}

export type DecisionTransition =
  | { ok: true; next: "approved" | "rejected"; reason: string | null }
  | { ok: false; error: "not_reviewable" | "already_reviewed" | "reason_required" };

export function decisionTransition(current: MetaApprovalStatus | null, input: ReviewDecision): DecisionTransition {
  const mapped = current === "pending_approval" ? "pending_review" : current === null ? null : "approved";
  return reviewTransition(mapped, input);
}
