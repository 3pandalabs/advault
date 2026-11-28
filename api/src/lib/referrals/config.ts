// THE referral program config (2026-11-28). Change the program here and only
// here: every commission, the partner dashboard and GET /referrals/program
// read these numbers. Pending owner review (Anil) before launch.
//
// A change applies to NEW commissions only. Each commission row stores the
// rate it was created with and its own payable date, so a change never
// rewrites money already earned. The public terms page
// (web/src/app/referral-terms) states the same numbers in words: change it in
// the same PR, and tell partners before a less generous change takes effect.
export const REFERRAL_PROGRAM = {
  /** Commission on OUR net revenue per payment, in basis points (2000 = 20%). */
  rateBps: 2000,
  /** Commissions are earned on a referred customer's payments for this many months, counted from their first paid payment. */
  months: 12,
  /** Days a commission waits before it becomes payable. A refund or chargeback inside the hold reverses it. */
  holdDays: 30,
  /** Smallest payout. Partners below it roll over to the next month. */
  minPayoutMinor: 2_500,
  /** IRS 1099-NEC threshold: partners paid this much in a calendar year need a W-9 (collected off-app, never in the app). */
  w9ThresholdMinor: 60_000,
  /** Payouts and commissions are USD only. Payments in any other currency earn nothing. */
  currency: "USD",
} as const;

/** How long the ?ref= cookie lasts. The web app (lib/referral.ts) and SiteVault use the same 60 days. */
export const REFERRAL_COOKIE_DAYS = 60;
