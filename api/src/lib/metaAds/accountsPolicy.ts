// Pure ad account allocation for the Meta pool. No db.

export type AccountStatus = "active" | "paused" | "disabled";

export type AllocCandidate = {
  adAccountId: string;
  status: AccountStatus;
  capCents: number;
  /** Sum of the daily budgets of the campaigns already counted against it. */
  usedCents: number;
};

export function headroomCents(a: Pick<AllocCandidate, "capCents" | "usedCents">): number {
  return a.capCents - a.usedCents;
}

/**
 * The active account with the most headroom that still fits the budget.
 * Paused and disabled accounts are never picked. Ties go to the lower id so
 * the choice is deterministic.
 */
export function pickAccount(accounts: AllocCandidate[], budgetCents: number): AllocCandidate | null {
  const fits = accounts
    .filter((a) => a.status === "active" && headroomCents(a) >= budgetCents)
    .sort((a, b) => headroomCents(b) - headroomCents(a) || a.adAccountId.localeCompare(b.adAccountId));
  return fits[0] ?? null;
}

/** Would adding this budget stay within the account's daily cap? */
export function fitsCap(a: Pick<AllocCandidate, "capCents" | "usedCents">, budgetCents: number): boolean {
  return a.usedCents + budgetCents <= a.capCents;
}
