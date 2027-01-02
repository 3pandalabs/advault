// sessionStorage autosave for the new-campaign wizard, so a refresh does not
// lose progress. Only plain, non-file state is saved, keyed by account id (an
// admin switching test customers must never see another account's draft).
// Never saved: the two required attestation ticks, the video-rights and
// before/after attestations (a refresh asks again), files, photos in progress.
// Pure on purpose: `storage` is passed in so it runs under node --test.

export const WIZARD_DRAFT_VERSION = 1;
const PREFIX = "advault.wizard.draft.v1.";

export type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function draftKey(userId: string): string {
  return PREFIX + userId;
}

export function saveDraft(storage: DraftStorage | null, userId: string, draft: Record<string, unknown>): void {
  if (!storage) return;
  try {
    storage.setItem(draftKey(userId), JSON.stringify({ v: WIZARD_DRAFT_VERSION, draft }));
  } catch {
    /* storage blocked or full: the wizard just works without resume */
  }
}

export function loadDraft(storage: DraftStorage | null, userId: string): Record<string, unknown> | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(draftKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { v?: number; draft?: unknown };
    if (parsed.v !== WIZARD_DRAFT_VERSION) return null;
    if (!parsed.draft || typeof parsed.draft !== "object" || Array.isArray(parsed.draft)) return null;
    return parsed.draft as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function clearDraft(storage: DraftStorage | null, userId: string | null): void {
  if (!storage || !userId) return;
  try {
    storage.removeItem(draftKey(userId));
  } catch {
    /* ignore */
  }
}

/**
 * Resume rules applied to a loaded draft: a video file cannot survive a
 * refresh, so a draft that chose "my own video" resumes no later than the
 * creative step (a YouTube link is only text, but its rights tick is asked
 * again, so it stops there too); the step is always one of 1-4.
 */
export function resumeStep(draft: { step?: unknown; source?: unknown }): number {
  const n = typeof draft.step === "number" && Number.isInteger(draft.step) ? draft.step : 1;
  const clamped = Math.min(4, Math.max(1, n));
  return draft.source === "video" || draft.source === "youtube" ? Math.min(clamped, 2) : clamped;
}
