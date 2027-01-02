"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, decideSpendApproval, listSpendApprovals, type SpendApprovalItem } from "@/lib/api/browser";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { countryNames } from "@/lib/countries";
import { formatDate, formatMoney } from "@/lib/utils";

/** Our own ads waiting for an OK on their exact total. Nothing launches from here. */
export function SpendQueue() {
  const [items, setItems] = useState<SpendApprovalItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const load = () =>
    listSpendApprovals()
      .then((r) => setItems(r.approvals))
      .catch(() => setError("Could not load the totals waiting for approval. Reload the page."));
  useEffect(() => {
    void load();
  }, []);

  async function decide(id: string, body: Parameters<typeof decideSpendApproval>[1]) {
    setBusy(true);
    setError(null);
    try {
      await decideSpendApproval(id, body);
      setRejecting(null);
      setReason("");
    } catch (e) {
      setError(e instanceof ApiError && e.detail ? e.detail : "That didn't work. Please try again.");
    } finally {
      await load();
      setBusy(false);
    }
  }

  return (
    <section className="mb-8">
      <h2 className="text-lg font-semibold">YouTube: totals waiting for approval</h2>
      {error && <p className="mt-2 text-sm text-red-300" role="alert">{error}</p>}
      {items?.length === 0 && <p className="mt-2 text-sm text-zinc-400">Nothing waiting.</p>}
      <div className="mt-3 space-y-3">
        {items?.map((a) => (
          <Card key={a.id}>
            <CardTitle>
              <Link href={`/dashboard/campaigns/${a.id}`} className="underline-offset-2 hover:underline">{a.name}</Link>:{" "}
              {formatMoney(a.totalMinor, a.currencyCode)} in total
            </CardTitle>
            <CardDescription>
              {a.owner} &middot; {a.businessName} &middot; {a.runDays} days &middot;{" "}
              {a.targetCountries?.length ? `all of ${countryNames(a.targetCountries)}` : `${a.zipCount} ZIP or PIN codes`}
              {a.requestedAt ? ` · asked ${formatDate(a.requestedAt)}` : ""}
            </CardDescription>
            {a.landingUrl && <CardDescription className="break-all">Sends people to {a.landingUrl}</CardDescription>}
            {a.changed && <p className="mt-2 text-sm text-amber-200">Changed since it was sent. The owner has to ask again.</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={busy || a.changed} onClick={() => decide(a.id, { decision: "approve", totalMinor: a.totalMinor })}>
                Approve {formatMoney(a.totalMinor, a.currencyCode)}
              </Button>
              {rejecting === a.id ? (
                <>
                  <Input className="max-w-xs" aria-label="Reason" placeholder="Reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                  <Button size="sm" variant="outline" disabled={busy || !reason.trim()} onClick={() => decide(a.id, { decision: "reject", reason: reason.trim() })}>
                    Send
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setReason(""); setRejecting(a.id); }}>
                  Don&apos;t approve
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>
    </section>
  );
}
