"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  draftCampaignMeta,
  getCampaignMeta,
  goLiveCampaignMeta,
  pauseCampaignMeta,
  requestCampaignMetaApproval,
  validateCampaignMeta,
  type Campaign,
  type MetaCampaignState,
  type MetaValidation,
} from "@/lib/api/browser";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/utils";
import { useMetaAdsAccess } from "@/components/MetaPlatformPicker";

// Facebook + Instagram ads for INTERNAL products only. It renders nothing
// unless the API says this caller is an admin or an internal account in
// internal mode: ordinary customers never see it. The ad runs from AdVault's
// own Page and Instagram account (no ad account for the viewer to connect).
// Internal viewers "Send for approval" and can always Pause; admins validate,
// create the paused draft and go live, and see the admin tooling. Meta spend is
// paid by 3PandaLabs: no wallet is charged, no balance needed.

const HOUSING = /\b(real[\s-]?estate|realt(or|ors|y)|housing|apartments?|condos?|property\s+management|homes?\s+for\s+(sale|rent)|letting\s+agent|mortgages?)\b/i;

const count = new Intl.NumberFormat("en-US");

function badgeTone(state: string | undefined): "success" | "danger" | "pending" | "neutral" {
  if (state === "live") return "success";
  if (state === "rejected" || state === "approval_rejected" || state === "account_problem" || state === "failed") return "danger";
  if (state === "pending_approval" || state === "waiting_review" || state === "approved_setting_up") return "pending";
  return "neutral";
}

function message(e: unknown): string {
  if (e instanceof ApiError) return e.detail || "Something went wrong. Please try again.";
  return "Something went wrong.";
}

export function MetaAdsCard({ campaign }: { campaign: Campaign }) {
  const { enabled, admin } = useMetaAdsAccess();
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
  const display = state?.display ?? null;
  const approval = state?.approval.status ?? null;
  const canSend = !admin && status === null && approval !== "pending_approval" && approval !== "approved";
  const t = state?.metrics.totals;

  return (
    <Card className="mt-6">
      <div className="flex items-center justify-between gap-3">
        <CardTitle>Facebook &amp; Instagram</CardTitle>
        <Badge tone={badgeTone(display?.state)}>{display?.label ?? "Not on Facebook & Instagram"}</Badge>
      </div>
      <CardDescription>
        This ad runs from AdVault&apos;s Facebook Page and Instagram account, with your business name in the
        video and text. Paid by 3PandaLabs, so no balance is needed. Nothing spends until an AdVault admin
        approves it and turns it on.
        {housing && " Housing ad: no age, gender or ZIP targeting, and the radius must be at least 15 miles."}
      </CardDescription>

      {display?.reason && display.state !== "failed" && (
        <p className={`mt-3 text-sm ${display.state === "rejected" || display.state === "approval_rejected" || display.state === "account_problem" ? "text-red-300" : "text-zinc-300"}`}>
          {display.reason}
        </p>
      )}
      {display?.state === "pending_approval" && (
        <p className="mt-3 text-sm text-amber-200">Sent. An AdVault admin will look at it and turn it on.</p>
      )}

      {wantsMeta && status === null && (
        <p className="mt-3 text-sm text-amber-300">
          {admin
            ? "You chose Facebook & Instagram: Validate, then Create draft. YouTube launches separately above and one never blocks the other."
            : "You chose Facebook & Instagram: send it for approval here. YouTube launches separately above and one never blocks the other."}
        </p>
      )}
      {error && <p className="mt-3 text-sm text-red-400" role="alert">{error}</p>}
      {state?.error && status === "failed" && <p className="mt-3 text-sm text-amber-300">Last attempt: {state.error}</p>}
      {admin && state?.adAccountId && <p className="mt-2 text-xs text-zinc-500">Ad account (admin): {state.adAccountId}</p>}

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
        {canSend && (
          <Button disabled={busy !== null} onClick={() => run("approval", () => requestCampaignMetaApproval(campaign.id))}>
            {busy === "approval" ? "Sending..." : approval === "rejected" ? "Fix and send for approval again" : "Send for approval"}
          </Button>
        )}
        {admin && (
          <Button variant="outline" disabled={busy !== null} onClick={() => run("validate", async () => setCheck(await validateCampaignMeta(campaign.id)))}>
            {busy === "validate" ? "Checking..." : "Validate"}
          </Button>
        )}
        {admin && (status === null || status === "failed") && (
          <Button disabled={busy !== null} onClick={() => run("draft", () => draftCampaignMeta(campaign.id))}>
            {busy === "draft" ? "Creating..." : "Create draft (paused)"}
          </Button>
        )}
        {admin && status === "paused" && !confirming && (
          <Button disabled={busy !== null} onClick={() => setConfirming(true)}>Go live</Button>
        )}
        {status === "live" && (
          <Button variant="outline" disabled={busy !== null} onClick={() => run("pause", () => pauseCampaignMeta(campaign.id))}>
            {busy === "pause" ? "Pausing..." : "Pause"}
          </Button>
        )}
      </div>

      {admin && confirming && status === "paused" && (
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
