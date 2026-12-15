import { runMetaMetricsSync } from "../lib/metaAds/metrics.js";

// Hourly Meta Insights pull for drafted/live Meta campaigns (admin-only
// feature, lib/metaAds). A no-op while META_ADS_MODE is off or unconfigured.
// Read-only at Meta; display metrics only, never a wallet debit.
const SYNC_INTERVAL_MS = Number(process.env.META_METRICS_SYNC_INTERVAL_MS ?? 60 * 60 * 1000);

function log(msg: string, extra?: unknown): void {
  console.log(JSON.stringify({ job: "meta-metrics-sync", msg, extra: extra ?? undefined }));
}

export function startMetaMetricsSync(): void {
  const tick = () =>
    runMetaMetricsSync()
      .then((r) => {
        if (r.campaigns) log("sync complete", r);
      })
      .catch((err) => log("sync threw", err instanceof Error ? err.message : "error"));
  void tick();
  setInterval(tick, SYNC_INTERVAL_MS).unref();
}
