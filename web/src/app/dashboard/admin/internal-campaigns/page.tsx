"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ApiError,
  addMetaAdAccount,
  decideMetaApproval,
  getMe,
  listInternalCampaigns,
  listMetaAdAccounts,
  listMetaApprovals,
  updateMetaAdAccount,
  type InternalCampaign,
  type MetaApprovalItem,
  type MetaPoolAccount,
} from "@/lib/api/browser";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatMoney } from "@/lib/utils";
import { SpendQueue } from "./spend-queue";

function errText(e: unknown): string {
  return e instanceof ApiError ? e.detail || "Something went wrong." : "Something went wrong.";
}

// Meta ads waiting for an admin: approve (creates the PAUSED draft), approve and
// go live (explicit), or reject with a reason the viewer sees. Hidden when Meta
// ads are off (the API answers 403).
function ApprovalQueue() {
  const [items, setItems] = useState<MetaApprovalItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const load = () =>
    Promise.all([listMetaApprovals("pending"), listMetaApprovals("needs_draft")])
      .then(([p, n]) => setItems([...p.approvals, ...n.approvals]))
      .catch(() => setItems(null));
  useEffect(() => {
    void load();
  }, []);

  if (items === null) return null;
  const decide = async (id: string, body: Parameters<typeof decideMetaApproval>[1]) => {
    setBusy(id);
    setError(null);
    try {
      await decideMetaApproval(id, body);
      setRejecting(null);
      setReason("");
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
      await load();
    }
  };

  return (
    <section className="mb-8">
      <h2 className="text-lg font-semibold">Facebook &amp; Instagram: waiting for approval</h2>
      {error && <p className="mt-2 text-sm text-red-300" role="alert">{error}</p>}
      {items.length === 0 && <p className="mt-2 text-sm text-zinc-400">Nothing waiting.</p>}
      <div className="mt-3 space-y-3">
        {items.map((a) => (
          <Card key={a.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <CardTitle>
                  <Link href={`/dashboard/campaigns/${a.id}`} className="underline-offset-2 hover:underline">{a.name}</Link>
                </CardTitle>
                <CardDescription>
                  {a.owner} &middot; {a.businessName} &middot; {formatMoney(a.dailyBudgetCents, a.currencyCode)} a day
                  {a.requestedAt ? ` · sent ${formatDate(a.requestedAt)}` : ""}
                </CardDescription>
                {a.approvalStatus === "approved" && (
                  <p className="mt-1 text-sm text-amber-200">Approved, but the draft is not created yet{a.metaError ? `: ${a.metaError}` : "."}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy !== null} onClick={() => decide(a.id, { decision: "approve" })}>
                  {a.approvalStatus === "approved" ? "Create draft" : "Approve (create paused draft)"}
                </Button>
                <Button variant="outline" disabled={busy !== null} onClick={() => decide(a.id, { decision: "approve", goLive: true })}>
                  Approve and go live
                </Button>
                {a.approvalStatus === "pending_approval" && (
                  <Button variant="ghost" disabled={busy !== null} onClick={() => setRejecting(rejecting === a.id ? null : a.id)}>
                    Reject
                  </Button>
                )}
              </div>
            </div>
            {rejecting === a.id && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Input
                  className="min-w-0 flex-1"
                  placeholder="Reason shown to the person who sent it"
                  value={reason}
                  maxLength={500}
                  onChange={(e) => setReason(e.target.value)}
                />
                <Button disabled={busy !== null || !reason.trim()} onClick={() => decide(a.id, { decision: "reject", reason })}>
                  Send rejection
                </Button>
              </div>
            )}
          </Card>
        ))}
      </div>
    </section>
  );
}

// The Meta ad account pool. Empty = the single account from env. Pausing or
// disabling an account stops new ads going to it; ads already on it show an
// account problem on their card.
function AdAccountPool() {
  const [accounts, setAccounts] = useState<MetaPoolAccount[] | null>(null);
  const [fallback, setFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newId, setNewId] = useState("");
  const [newCap, setNewCap] = useState("200");

  const load = () =>
    listMetaAdAccounts()
      .then((d) => {
        setAccounts(d.accounts);
        setFallback(d.fallbackToEnv);
      })
      .catch(() => setAccounts(null));
  useEffect(() => {
    void load();
  }, []);
  if (accounts === null) return null;

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    }
    await load();
  };

  return (
    <section className="mb-8">
      <h2 className="text-lg font-semibold">Meta ad accounts</h2>
      <p className="mt-1 text-sm text-zinc-400">
        New ads go to the active account with the most room under its daily cap.
        {fallback && " Using the one account from the server settings: add accounts here to start a pool (add that one too)."}
      </p>
      {error && <p className="mt-2 text-sm text-red-300" role="alert">{error}</p>}
      <div className="mt-3 space-y-2">
        {accounts.map((a) => (
          <Card key={a.adAccountId}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>{a.adAccountId}</CardTitle>
                <CardDescription>
                  {formatMoney(a.usedCents, "USD")} of {formatMoney(a.dailySpendCapCents, "USD")} a day in use
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={a.status === "active" ? "success" : a.status === "paused" ? "pending" : "danger"}>{a.status}</Badge>
                {a.source === "pool" && (
                  <>
                    {a.status !== "active" && (
                      <Button variant="outline" onClick={() => act(() => updateMetaAdAccount(a.adAccountId, { status: "active" }))}>Activate</Button>
                    )}
                    {a.status === "active" && (
                      <Button variant="outline" onClick={() => act(() => updateMetaAdAccount(a.adAccountId, { status: "paused" }))}>Pause</Button>
                    )}
                    {a.status !== "disabled" && (
                      <Button variant="ghost" onClick={() => act(() => updateMetaAdAccount(a.adAccountId, { status: "disabled" }))}>Disable</Button>
                    )}
                  </>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await addMetaAdAccount({ adAccountId: newId.trim(), dailySpendCapCents: Math.round(Number(newCap) * 100) });
            setNewId("");
          });
        }}
      >
        <label className="text-sm text-zinc-300">
          Ad account id
          <Input value={newId} onChange={(e) => setNewId(e.target.value)} placeholder="digits, no act_" />
        </label>
        <label className="text-sm text-zinc-300">
          Daily cap (USD)
          <Input value={newCap} onChange={(e) => setNewCap(e.target.value)} inputMode="numeric" />
        </label>
        <Button type="submit" disabled={!/^(act_)?\d{5,20}$/.test(newId.trim()) || !(Number(newCap) >= 1)}>Add account</Button>
      </form>
    </section>
  );
}

// Admin-only: campaigns owned by our own internal accounts (AdVault, RsvpVault,
// SiteVault, ...), from GET /admin/internal-campaigns (which enforces admin
// itself). Each opens the normal campaign page read-only, where the Facebook &
// Instagram card works.

export default function AdminInternalCampaignsPage() {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [list, setList] = useState<InternalCampaign[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getMe()
      .then((me) => setAllowed(me.role === "admin"))
      .catch(() => setAllowed(false));
  }, []);

  useEffect(() => {
    if (!allowed) return;
    listInternalCampaigns()
      .then((d) => setList(d.campaigns))
      .catch(() => setError("Could not load the internal campaigns."));
  }, [allowed]);

  if (allowed === null) return <p className="text-sm text-zinc-500">Loading…</p>;
  if (!allowed) return <p className="text-sm text-zinc-400">This page is for AdVault admins.</p>;

  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Internal campaigns</h1>
      <p className="mt-1 mb-6 text-sm text-zinc-400">
        Campaigns run by our own accounts. Open one to see it and to put it on Facebook &amp; Instagram.
      </p>
      <SpendQueue />
      <ApprovalQueue />
      <AdAccountPool />
      {error && <p className="text-sm text-red-300">{error}</p>}
      {list && list.length === 0 && <p className="text-sm text-zinc-400">No internal campaigns yet.</p>}
      <div className="space-y-3">
        {(list ?? []).map((c) => (
          <Card key={c.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <CardTitle>
                  <Link href={`/dashboard/campaigns/${c.id}`} className="underline-offset-2 hover:underline">
                    {c.name}
                  </Link>
                </CardTitle>
                <CardDescription>
                  {c.owner} &middot; created {formatDate(c.createdAt)}
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge tone="pending">{c.status}</Badge>
                <Badge tone={c.youtubeLaunched ? "success" : "pending"}>
                  {c.youtubeLaunched ? "YouTube launched" : "YouTube not launched"}
                </Badge>
                <Badge tone={c.metaStatus === "live" ? "success" : c.metaStatus === "failed" ? "danger" : "pending"}>
                  {c.metaStatus ? `Meta: ${c.metaStatus}` : "Meta: not set up"}
                </Badge>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
