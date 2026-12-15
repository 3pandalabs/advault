"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  draftCampaignMeta,
  getCampaignMeta,
  goLiveCampaignMeta,
  pauseCampaignMeta,
  validateCampaignMeta,
  type Campaign,
  type MetaCampaignState,
  type MetaValidation,
} from "@/lib/api/browser";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/utils";
import { useMetaAdsEnabled } from "@/components/MetaPlatformPicker";

// Facebook + Instagram ads for INTERNAL products. ADMIN-ONLY: the page mounts
// this only for an admin, and it renders nothing unless the API reports Meta
// ads are on. Everything is created PAUSED; "Go live" is a separate, confirmed
// press. Meta spend is paid by 3PandaLabs: no wallet is charged.

const HOUSING = /\b(real[\s-]?estate|realt(or|ors|y)|housing|apartments?|condos?|property\s+management|homes?\s+for\s+(sale|rent)|letting\s+agent|mortgages?)\b/i;

const count = new Intl.NumberFormat("en-US");

function message(e: unknown): string {
  if (e instanceof ApiError) return e.message || e.code || "Something went wrong.";
  return "Something went wrong.";
}

export function MetaAdsCard({ campaign }: { campaign: Campaign }) {
  const enabled = useMetaAdsEnabled();
  const [state, setState] = useState<MetaCampaignState | null>(null);
  const [check, setCheck] = useState<MetaValidation | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The wizard's Platform choice arrives as ?platform=meta|both.
  const [wantsMeta] = useState(() => {
    if (typeof window === "undefined") return false;
    const p = new URLSearchParams(window.location.search).get("platform");
    return p === "meta" || p === "both";
  });

  const load = useCallback(
    () => getCampaignMeta(campaign.id).then(setState).catch((e) => setError(message(e))),
    [campaign.id],
  );
  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  if (!enabled) return null;

  const run = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  const housing = HOUSING.test(campaign.businessCategory);
  const status = state?.status ?? null;
  const t = state?.metrics.totals;

  return (
    <Card className="mt-6">
      <div className="flex items-center justify-between gap-3">
        <CardTitle>Facebook &amp; Instagram (admin)</CardTitle>
        <Badge>{status ?? "not on Meta"}</Badge>
      </div>
      <CardDescription>
        Internal ads, paid by 3PandaLabs. Created paused; nothing spends until you go live.
        {housing && " Housing ad: no age, gender or ZIP targeting, and the radius must be at least 15 miles."}
      </CardDescription>

      {wantsMeta && status === null && (
        <p className="mt-3 text-sm text-amber-300">
          You chose Facebook &amp; Instagram: Validate, then Create draft. YouTube launches separately above and one never blocks the other.
        </p>
      )}
      {error && <p className="mt-3 text-sm text-red-400" role="alert">{error}</p>}
      {state?.error && status === "failed" && <p className="mt-3 text-sm text-amber-300">Last attempt: {state.error}</p>}

      {check && (
        <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] p-3 text-sm">
          <p className={check.ok ? "text-emerald-400" : "text-red-400"}>
            {check.ok ? "Ready: Meta accepted the check." : "Not ready yet."}
          </p>
          {check.issues.map((i) => (
            <p key={i.code} className="mt-1 text-zinc-300">{i.detail}</p>
          ))}
          {check.metaCheck === "failed" && check.metaDetail && <p className="mt-1 text-zinc-300">{check.metaDetail}</p>}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy !== null} onClick={() => run("validate", async () => setCheck(await validateCampaignMeta(campaign.id)))}>
          {busy === "validate" ? "Checking..." : "Validate"}
        </Button>
        {(status === null || status === "failed") && (
          <Button disabled={busy !== null} onClick={() => run("draft", () => draftCampaignMeta(campaign.id))}>
            {busy === "draft" ? "Creating..." : "Create draft (paused)"}
          </Button>
        )}
        {status === "paused" && !confirming && (
          <Button disabled={busy !== null} onClick={() => setConfirming(true)}>Go live</Button>
        )}
        {status === "live" && (
          <Button variant="outline" disabled={busy !== null} onClick={() => run("pause", () => pauseCampaignMeta(campaign.id))}>
            {busy === "pause" ? "Pausing..." : "Pause"}
          </Button>
        )}
      </div>

      {confirming && status === "paused" && (
        <div className="mt-4 rounded-lg border border-amber-400/40 bg-amber-400/5 p-3 text-sm text-zinc-200">
          <p className="font-medium">Turn this ad on at Meta?</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-zinc-300">
            <li>Budget: {formatMoney(campaign.dailyBudgetCents, campaign.currencyCode)} per day, paid by 3PandaLabs.</li>
            <li>Dates: starts now{campaign.endsOn ? `, ends ${campaign.endsOn}` : campaign.runDays ? `, runs ${campaign.runDays} days` : ", no end date"}.</li>
            <li>Reach: {campaign.radiusMiles} miles around the target address (or the ZIP codes).</li>
            {housing && <li>Housing ad: Meta applies its housing rules (no age, gender or ZIP targeting).</li>}
          </ul>
          <div className="mt-3 flex gap-2">
            <Button
              disabled={busy !== null}
              onClick={() =>
                run("golive", async () => {
                  await goLiveCampaignMeta(campaign.id);
                  setConfirming(false);
                })
              }
            >
              {busy === "golive" ? "Turning on..." : "Yes, go live"}
            </Button>
            <Button variant="ghost" disabled={busy !== null} onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {t && status && status !== "failed" && (
        <p className="mt-4 text-sm text-zinc-400">
          Last 30 days: {count.format(t.impressions)} shown, {count.format(t.reach)} reached,{" "}
          {count.format(t.linkClicks)} link clicks, {formatMoney(Math.round(t.spendMicros / 10_000), "USD")} spent.
        </p>
      )}
    </Card>
  );
}
