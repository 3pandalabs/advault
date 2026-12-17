"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  createIndiaTestCustomer,
  getIndiaPilotAdmin,
  getMe,
  setIndiaTestCustomerRegion,
  switchToTestCustomer,
  type IndiaPilotAdmin,
} from "@/lib/api/browser";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { INDIA_PILOT_BUILD, inr, monthlyEquivalentInr } from "@/lib/india";

// Admin-only: India pilot, step 1 (docs/india-pilot.md). Flag state, limits,
// what is built / still manual, and test India-region accounts to click through.
// The API enforces admin itself (GET /admin/india-pilot); this page hides the UI.

type Item = { label: string; detail?: string };
const BUILT: Item[] = [
  { label: "INDIA_PILOT_MODE flag (off | admin) and gating", detail: "API + web build flag; off = nothing changes" },
  { label: "users.region (US | IN), fixed at signup", detail: "migration 0058; never changed by IP location" },
  { label: "INR daily budget, floor and monthly equivalent", detail: "Rs 150/day default (INDIA_MIN_DAILY_BUDGET_INR)" },
  { label: "PIN code / city targeting plan", detail: "tested with fixtures; no live Google call" },
  { label: "billing_mode forced to customer; no AdVault charge path", detail: "tests prove no Stripe/Razorpay call for IN" },
  { label: "/in/ landing + pricing, draft privacy + terms", detail: "admin preview only, noindex" },
  { label: "Region banner (suggestion), cookie, footer toggle, hreflang", detail: "admin preview only" },
  { label: "+91 line on the end card", detail: "the advertiser's own number, only for IN accounts" },
  { label: "Hindi / Telugu language field + voice stub + draft scripts", detail: "no audio generated; needs native review" },
];
const MANUAL: Item[] = [
  { label: "Google Ads India: MCC / account currency INR + the advertiser's own billing setup" },
  { label: "Verify Google's real INR Demand Gen daily minimum and PIN-code constants (live suggest call)" },
  { label: "Native-speaker review of Hindi and Telugu scripts; approve voices and spend" },
  { label: "Legal review of /in/privacy and /in/terms; tax adviser review of the GST explanation" },
];
const MISSING: Item[] = [
  { label: "Public sign-up as IN (mode 'public' does not exist yet)" },
  { label: "Razorpay / merchant of record (step 2, NOT built)" },
  { label: "Android / TWA and SiteVault India pages (out of scope; SiteVault is another repo)" },
  { label: "Server-rendered hreflang and sitemap entries for /in/ (only when public)" },
];

function List({ items, tone }: { items: Item[]; tone: "success" | "pending" | "danger" }) {
  return (
    <ul className="mt-3 space-y-2 text-sm">
      {items.map((i) => (
        <li key={i.label} className="flex gap-2">
          <Badge tone={tone}>{tone === "success" ? "built" : tone === "pending" ? "manual" : "missing"}</Badge>
          <span className="text-zinc-300">
            {i.label}
            {i.detail && <span className="block text-xs text-zinc-500">{i.detail}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function IndiaPilotAdminPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [data, setData] = useState<IndiaPilotAdmin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getMe()
      .then((me) => setAllowed(me.role === "admin"))
      .catch(() => setAllowed(false));
  }, []);

  const load = useCallback(() => {
    getIndiaPilotAdmin()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err) => setError(err instanceof ApiError ? err.code : "request_failed"));
  }, []);
  useEffect(() => {
    if (allowed) load();
  }, [allowed, load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      setError(null);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? (err.detail ?? err.code) : "request_failed");
    } finally {
      setBusy(false);
    }
  }

  if (allowed === null) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (!allowed) return <p className="text-sm text-zinc-400">This page is for AdVault admins.</p>;

  const off = error === "not_found" || data?.mode === "off";

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">India pilot</h1>
      <p className="mt-1 text-sm text-zinc-400">
        Step 1: a free pilot. The advertiser&apos;s own card pays Google; AdVault charges nothing. Admin preview only.
      </p>

      {error && error !== "not_found" && (
        <p className="mt-4 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-200">{error}</p>
      )}

      <Card className="mt-6">
        <CardTitle>Flags</CardTitle>
        <ul className="mt-3 space-y-1 text-sm text-zinc-300">
          <li>
            API <code>INDIA_PILOT_MODE</code>: <Badge tone={off ? "neutral" : "success"}>{error === "not_found" ? "off" : (data?.mode ?? "…")}</Badge>
          </li>
          <li>
            Web build <code>NEXT_PUBLIC_INDIA_PILOT_MODE</code>: <Badge tone={INDIA_PILOT_BUILD ? "success" : "neutral"}>{INDIA_PILOT_BUILD ? "admin" : "off"}</Badge>
          </li>
        </ul>
        {off && (
          <p className="mt-3 text-sm text-amber-200">
            The pilot is off: no India page, banner or test account works. Set both flags to <code>admin</code> (see docs/india-pilot.md).
          </p>
        )}
        {data && !off && (
          <ul className="mt-3 space-y-1 text-sm text-zinc-400">
            <li>Daily budget: {inr(data.minDailyBudgetInr)} to {inr(data.maxDailyBudgetInr)} (about {inr(monthlyEquivalentInr(data.minDailyBudgetInr))} a month at the floor)</li>
            <li>Billing for IN accounts: <strong className="text-zinc-200">{data.billingModeForIn}</strong> (advertiser pays Google). AdVault charges: <strong className="text-zinc-200">{data.chargesEnabledForIn ? "yes" : "never"}</strong></li>
            <li>India-region accounts: {data.inAccounts}</li>
          </ul>
        )}
        {INDIA_PILOT_BUILD && (
          <p className="mt-3 text-sm">
            <Link href="/in/" className="text-amber-300 underline">Open /in/ (admin preview)</Link> ·{" "}
            <Link href="/in/privacy" className="text-amber-300 underline">privacy draft</Link> ·{" "}
            <Link href="/in/terms" className="text-amber-300 underline">terms draft</Link>
          </p>
        )}
      </Card>

      {data && !off && (
        <Card className="mt-6">
          <CardTitle>India test accounts</CardTitle>
          <CardDescription>
            A test customer in region IN (INR, +91). Switch into it, then open{" "}
            <Link href="/dashboard/campaigns/new" className="text-amber-300 underline">New campaign</Link> to click through the INR flow. Nothing is charged and launch is a dry run. You can move a test account between regions until it has a campaign.
          </CardDescription>
          <form
            className="mt-4 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) void run(async () => { await createIndiaTestCustomer(name.trim(), phone.trim() || undefined); setName(""); setPhone(""); });
            }}
          >
            <div>
              <Label htmlFor="in-name">Business name</Label>
              <Input id="in-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Sri Sai Tiffins" maxLength={120} />
            </div>
            <div>
              <Label htmlFor="in-phone">+91 mobile (optional)</Label>
              <Input id="in-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" />
            </div>
            <Button type="submit" disabled={busy || !name.trim()}>Create India test account</Button>
          </form>
          <ul className="mt-4 divide-y divide-white/5 text-sm">
            {data.testCustomers.length === 0 && <li className="py-2 text-zinc-500">No test accounts yet.</li>}
            {data.testCustomers.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="text-zinc-200">{c.name}</span>
                <Badge tone={c.region === "IN" ? "success" : "neutral"}>{c.region}</Badge>
                <Button type="button" variant="outline" disabled={busy} onClick={() => run(async () => { await switchToTestCustomer(c.id); window.location.assign("/dashboard"); })}>
                  Switch into
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => run(() => setIndiaTestCustomerRegion(c.id, c.region === "IN" ? "US" : "IN"))}>
                  Make it {c.region === "IN" ? "US" : "India"}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card><CardTitle>Built</CardTitle><List items={BUILT} tone="success" /></Card>
        <Card><CardTitle>Still manual</CardTitle><List items={MANUAL} tone="pending" /></Card>
        <Card><CardTitle>Not built</CardTitle><List items={MISSING} tone="danger" /></Card>
      </div>
    </div>
  );
}
