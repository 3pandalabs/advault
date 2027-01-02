"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  decideSpendApproval,
  getSpendApproval,
  requestSpendApproval,
  updateCampaign,
  type Campaign,
  type SpendApproval,
} from "@/lib/api/browser";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/utils";

const DAYS = [7, 14] as const;

/**
 * The money lock for our own ads: a fixed total, approved by an admin, that
 * Google will not go past. Shown when the ad needs it, and to admins on any
 * campaign that has not launched (asking opts it in).
 */
export function SpendApprovalCard({
  campaign,
  isAdmin,
  onSaved,
}: {
  campaign: Campaign;
  isAdmin: boolean;
  onSaved: (c: Campaign) => void;
}) {
  const [s, setS] = useState<SpendApproval | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      getSpendApproval(campaign.id)
        .then((r) => {
          setS(r);
          setFailed(false);
        })
        .catch(() => setFailed(true)),
    [campaign.id],
  );
  // Again when the budget, days or videos change: each can change the answer.
  useEffect(() => {
    void load();
  }, [load, campaign.dailyBudgetCents, campaign.runDays, campaign.googleCampaignResourceName]);

  async function run(go: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await go();
    } catch (err) {
      setError(err instanceof ApiError && err.detail ? err.detail : "That didn't work. Please try again.");
    } finally {
      await load();
      setBusy(false);
    }
  }

  const launched = Boolean(campaign.googleCampaignResourceName);
  if (failed) return <p className="mb-4 text-sm text-red-300">We couldn&apos;t load this ad&apos;s spending limit. Reload the page.</p>;
  if (!s) return null;
  if (launched) {
    return s.capMinor ? (
      <p className="mb-4 text-sm text-zinc-400">
        Spending limit: {formatMoney(s.capMinor, s.currencyCode)} for the whole ad. Google stops it there.
      </p>
    ) : null;
  }
  if (!s.needed && !isAdmin) return null;

  const total = s.totalMinor;
  const money = total === null ? "" : formatMoney(total, s.currencyCode);
  return (
    <Card className="mb-4">
      <CardTitle>Total spend{s.needed ? "" : " (optional)"}</CardTitle>
      <CardDescription>
        A fixed total for the whole ad. An admin approves it before the ad can start, and Google never spends more than that.
      </CardDescription>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-zinc-300">
        <span>Runs for:</span>
        {DAYS.map((d) => (
          <Button
            key={d}
            size="sm"
            variant={s.runDays === d ? "default" : "outline"}
            aria-pressed={s.runDays === d}
            disabled={busy || s.runDays === d}
            onClick={() => run(async () => onSaved(await updateCampaign(campaign.id, { runDays: d })))}
          >
            {d === 7 ? "1 week" : "2 weeks"}
          </Button>
        ))}
      </div>
      {total !== null && (
        <p className="mt-3 text-sm text-zinc-200">
          {formatMoney(campaign.dailyBudgetCents, s.currencyCode)} a day × {s.runDays} days = <strong>{money} in total</strong>
        </p>
      )}
      {s.state === "approved" ? (
        <p className="mt-3 text-sm text-emerald-300">Approved: {money} in total. You can launch.</p>
      ) : (
        <p className="mt-3 text-sm text-amber-200">
          {s.state === "spend_approval_rejected" && s.reason ? `Not approved: ${s.reason}` : s.detail}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {total !== null && s.state !== "approved" && s.state !== "spend_approval_pending" && (
          <Button size="sm" disabled={busy} onClick={() => run(() => requestSpendApproval(campaign.id, total))}>
            Ask to approve {money}
          </Button>
        )}
        {total !== null && s.state === "spend_approval_pending" && isAdmin && (
          <Button size="sm" disabled={busy} onClick={() => run(() => decideSpendApproval(campaign.id, { decision: "approve", totalMinor: total }))}>
            Approve {money} in total
          </Button>
        )}
      </div>
      {error && <p className="mt-3 text-sm text-red-300" role="alert">{error}</p>}
    </Card>
  );
}
