"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, getReferralMe, setReferralPayoutEmail, type ReferralMe } from "@/lib/api/browser";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

// "Refer & earn" (2026-11-28, api routes/referrals.ts). Any signed-in account
// gets a code that works on AdVault AND SiteVault (one shared account). The
// numbers on this page come from the API's ONE program config
// (api/src/lib/referrals/config.ts). Nothing here takes a payment, so it is
// the same inside the Android app; commissions only come from website
// payments (Stripe).

const usd = (minor: number) =>
  (minor / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="mt-3">
      <p className="text-xs text-zinc-500">{label}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-200">
          {value}
        </code>
        <Button type="button" variant="outline" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-zinc-100">{value}</p>
    </div>
  );
}

export default function ReferPage() {
  const [me, setMe] = useState<ReferralMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [payout, setPayout] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    getReferralMe()
      .then((m) => {
        setMe(m);
        setPayout(m.payoutEmail ?? "");
      })
      .catch(() => setError("Could not load your referral link. Please try again."));
  }, []);

  async function savePayout(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(null);
    setError(null);
    try {
      const r = await setReferralPayoutEmail(payout);
      setPayout(r.payoutEmail ?? "");
      setSaved(r.payoutEmail ? "Saved." : "Removed.");
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === "invalid_payout_email"
          ? "Enter the email address of your PayPal or Wise account."
          : "Could not save. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  const p = me?.program;
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Refer &amp; earn</h1>
      <p className="mt-2 max-w-2xl text-sm text-zinc-400">
        Know a local business that needs ads or a website? Share your link. When someone you refer pays for AdVault or
        SiteVault, you earn {p ? `${p.ratePercent}%` : "a share"} of what they pay us
        {p ? ` for their first ${p.months} months` : ""}. Ad budget that goes to Google doesn&apos;t count.
      </p>

      {error && (
        <p className="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-200">{error}</p>
      )}

      {!me ? (
        !error && <p className="mt-6 text-sm text-zinc-500">Loading…</p>
      ) : (
        <>
          <Card className="mt-6">
            <CardTitle>Your link</CardTitle>
            <CardDescription>
              Works on both sites. The first link someone opens counts, for {p?.cookieDays ?? 60} days.
            </CardDescription>
            <CopyRow label="AdVault (video ads)" value={me.links.advault} />
            <CopyRow label="SiteVault (websites)" value={me.links.sitevault} />
            <CopyRow label="Your code" value={me.code} />
          </Card>

          <Card className="mt-6">
            <CardTitle>How you&apos;re doing</CardTitle>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Link clicks" value={me.clicks.toLocaleString("en-US")} />
              <Stat label="Sign-ups" value={me.signups.toLocaleString("en-US")} />
              <Stat label="Paying customers" value={me.payingCustomers.toLocaleString("en-US")} />
              <Stat label="Pending" value={usd(me.pendingMinor)} />
              <Stat label="Ready to pay" value={usd(me.payableMinor)} />
              <Stat label="Paid to you" value={usd(me.paidMinor)} />
            </div>
            <p className="mt-3 text-xs text-zinc-500">
              New earnings wait {p?.holdDays ?? 30} days (in case of a refund), then become ready to pay. We pay once a
              month by PayPal or Wise when you have at least {usd(p?.minPayoutMinor ?? 2500)} ready; less rolls over.
            </p>
          </Card>

          <Card className="mt-6">
            <CardTitle>Where we pay you</CardTitle>
            <CardDescription>
              The email address of your PayPal or Wise account. Never enter bank or card numbers here. If you earn $600 or
              more in a year we&apos;ll email you for a W-9 form; we never ask for tax numbers on this site.
            </CardDescription>
            <form onSubmit={savePayout} className="mt-4 flex flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <Label htmlFor="payout-email">PayPal or Wise email</Label>
                <Input
                  id="payout-email"
                  type="email"
                  autoComplete="email"
                  value={payout}
                  onChange={(e) => setPayout(e.target.value)}
                  placeholder="you@example.com"
                  maxLength={254}
                />
              </div>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </form>
            {saved && <p className="mt-2 text-sm text-emerald-300">{saved}</p>}
          </Card>

          <p className="mt-6 text-sm text-zinc-400">
            Please tell people you earn from your link. Read the{" "}
            <Link href="/referral-terms" className="text-sky-300 underline underline-offset-2">
              referral program terms
            </Link>{" "}
            before you share it.
          </p>
        </>
      )}
    </div>
  );
}
