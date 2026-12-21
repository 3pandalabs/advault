import { and, eq, inArray, isNotNull, like, ne } from "drizzle-orm";
import { db } from "../../db/index.js";
import { campaigns, ledgerEntries, users, wallets } from "../../db/schema.js";
import { applyEntry, DuplicateLedgerEntry } from "../wallet/index.js";
import { ledgerByDay, META_SPEND_REF_PREFIX, spendCorrection } from "../wallet/spendDelta.js";
import type { Currency } from "../pricing/index.js";
import type { MetaDailyRow } from "./insights.js";
import type { WalletSwitch } from "./env.js";

// Meta spend -> the shared wallet (2026-12-20, Meta for customers PR 2).
//
// Mirrors the Google sync (render/spendSync.ts): re-read the last 7 days of
// Meta Insights per campaign and write only the DIFFERENCE from what the
// ledger holds for that campaign-day (lib/wallet/spendDelta, prefix "meta:"
// so keys never collide with Google's "gads:"), tagged platform='meta'.
//
// Only CUSTOMER campaigns: spend on internal/admin owners' campaigns is the
// LLC's own card money and never touches a wallet.
//
// LOG-ONLY by default (META_SPEND_DEBIT): the same computation runs and the
// would-be rows are counted and logged, but NOTHING is written to the ledger.
// "on" writes. Insights money is assumed to be in the campaign's currency
// (pool accounts are USD).

export const META_LOOKBACK_DAYS = 7;

export type MetaSpendSyncResult = {
  mode: WalletSwitch;
  campaigns: number;
  /** Ledger rows written (mode "on"). */
  recorded: number;
  /** Rows the sync WOULD write (log-only). */
  wouldRecord: number;
  /** Net minor units the sync would debit (log-only) or did debit (on), this run. */
  netDebitMinor: number;
  failed: number;
};

const microsToMinor = (micros: number) => Math.round(micros / 10_000);

export async function syncMetaSpend(args: {
  mode: WalletSwitch;
  fetchDaily: (metaCampaignId: string, days: number) => Promise<MetaDailyRow[]>;
  log?: (msg: string, extra?: unknown) => void;
}): Promise<MetaSpendSyncResult> {
  const log = args.log ?? (() => {});
  const out: MetaSpendSyncResult = { mode: args.mode, campaigns: 0, recorded: 0, wouldRecord: 0, netDebitMinor: 0, failed: 0 };

  const list = await db
    .select({ id: campaigns.id, userId: campaigns.userId, metaCampaignId: campaigns.metaCampaignId, currencyCode: campaigns.currencyCode })
    .from(campaigns)
    .innerJoin(users, eq(users.id, campaigns.userId))
    .where(
      and(
        isNotNull(campaigns.metaCampaignId),
        inArray(campaigns.metaStatus, ["paused", "live"]),
        // Only customers an admin invited (users.meta_ads_enabled). Everyone else
        // is skipped entirely: no Insights call, no ledger row, no log line.
        eq(users.metaAdsEnabled, true),
        eq(users.isInternal, false),
        ne(users.role, "admin"),
      ),
    );

  for (const c of list) {
    out.campaigns += 1;
    let days: MetaDailyRow[];
    try {
      days = await args.fetchDaily(c.metaCampaignId!, META_LOOKBACK_DAYS);
    } catch (err) {
      out.failed += 1;
      log("meta insights failed for a campaign", { campaignId: c.id, error: err instanceof Error ? err.message : "error" });
      continue;
    }
    const held = ledgerByDay(
      await db
        .select({ externalRef: ledgerEntries.externalRef, amountMinor: ledgerEntries.amountMinor })
        .from(ledgerEntries)
        .innerJoin(wallets, eq(wallets.id, ledgerEntries.walletId))
        .where(and(eq(wallets.userId, c.userId), like(ledgerEntries.externalRef, `${META_SPEND_REF_PREFIX}${c.id}:%`))),
      c.id,
      META_SPEND_REF_PREFIX,
    );
    for (const day of days) {
      const fix = spendCorrection({
        campaignId: c.id,
        date: day.date,
        reportedMinor: microsToMinor(day.spendMicros),
        ledger: held.get(day.date),
        prefix: META_SPEND_REF_PREFIX,
      });
      if (!fix) continue;
      if (args.mode !== "on") {
        out.wouldRecord += 1;
        out.netDebitMinor += -fix.amountMinor;
        log("LOG-ONLY: would debit Meta spend", { campaignId: c.id, date: day.date, type: fix.type, amountMinor: fix.amountMinor });
        continue;
      }
      try {
        await applyEntry({
          userId: c.userId,
          currency: c.currencyCode as Currency,
          type: fix.type,
          amountMinor: fix.amountMinor,
          description: fix.type === "spend" ? `Meta ads spend ${day.date}` : `Meta ads spend ${day.date} lowered by Meta`,
          campaignId: c.id,
          externalRef: fix.externalRef,
          platform: "meta",
          // Meta has already spent this money; the wallet clamps at zero and the
          // shortfall stays visible in the ledger (wallet.reconcile()).
          allowOverdraft: true,
        });
        out.recorded += 1;
        out.netDebitMinor += -fix.amountMinor;
      } catch (err) {
        if (err instanceof DuplicateLedgerEntry) continue;
        out.failed += 1;
        log("failed to record Meta spend", { campaignId: c.id, error: String(err) });
      }
    }
  }
  return out;
}
