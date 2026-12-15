"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getMe, listInternalCampaigns, type InternalCampaign } from "@/lib/api/browser";
import { Badge, Card, CardDescription, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/utils";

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
