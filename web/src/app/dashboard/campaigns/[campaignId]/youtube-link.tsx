"use client";

import { useState } from "react";
import { ApiError, linkYoutubeVideo } from "@/lib/api/browser";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AttestationChecks, useAttestation } from "@/components/AttestationChecks";
import { isYoutubeLink } from "../new/validators";

// "Use a video already on YouTube": the ad runs the creator's own video, so
// people who subscribe from it subscribe to the creator. Nothing is uploaded.
export function YoutubeLink({ campaignId, onLinked }: { campaignId: string; onLinked: () => void }) {
  const [url, setUrl] = useState("");
  const [rights, setRights] = useState(false);
  const [ticks, setTicks, attestation] = useAttestation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add() {
    if (!attestation) return;
    setBusy(true);
    setError(null);
    try {
      await linkYoutubeVideo(campaignId, url.trim(), attestation);
      onLinked();
    } catch (err) {
      setError(err instanceof ApiError && err.detail ? err.detail : "Could not add this video. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mb-4 border-dashed">
      <CardTitle>Use a video already on YouTube</CardTitle>
      <CardDescription>
        Paste its link. Your ad runs that same video, so new subscribers join your own channel. It must be public or unlisted.
      </CardDescription>
      <Input
        className="mt-4"
        aria-label="YouTube link"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://youtu.be/…"
        disabled={busy}
      />
      <label className="mt-4 flex items-start gap-2 text-sm text-zinc-300">
        <input type="checkbox" className="mt-0.5" checked={rights} onChange={(e) => setRights(e.target.checked)} />
        <span>I own or have the rights to everything in this video, including the music. No copyrighted music.</span>
      </label>
      <AttestationChecks className="mt-3" value={ticks} onChange={setTicks} disabled={busy} />
      <Button className="mt-3" variant="outline" size="sm" disabled={busy || !rights || !attestation || !isYoutubeLink(url)} onClick={add}>
        {busy ? "Checking…" : "Use this video"}
      </Button>
      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
    </Card>
  );
}
