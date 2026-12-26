// The business picked on the landing page, carried through sign-up to the
// first campaign. sessionStorage only (this tab, gone when it closes): the
// Google place id plus the name and category the owner just saw. No contact
// details, nothing in a URL.
const KEY = "av_pending_place";

export type PendingPlace = { placeId: string; name: string; category: string | null };

export function savePendingPlace(p: PendingPlace): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // storage blocked: the owner just finds their business again later.
  }
}

export function readPendingPlace(): PendingPlace | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<PendingPlace>;
    if (typeof p.placeId !== "string" || !/^[A-Za-z0-9_-]{10,300}$/.test(p.placeId)) return null;
    return {
      placeId: p.placeId,
      name: typeof p.name === "string" ? p.name.slice(0, 120) : "",
      category: typeof p.category === "string" ? p.category.slice(0, 60) : null,
    };
  } catch {
    return null;
  }
}

export function clearPendingPlace(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}
