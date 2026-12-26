"use client";

import Link from "next/link";
import { useState } from "react";
import { ApiError, publicPlacePreview, publicSearchPlaces, type PlaceCandidate, type PublicPlacePreview } from "@/lib/api/browser";
import { categoryForPlace, sampleHeadline, searchQueryFromInput } from "@/lib/businessLookup";
import { savePendingPlace } from "@/lib/pendingPlace";
import { useRouter } from "next/navigation";
import { errorCode, track } from "@/lib/track";

// "Type your business name or paste your Google/website link" (landing + ad
// click page). Looks the business up on Google through the public, rate-limited
// API route and shows a preview card with a sample ad line, all before sign-up
// and at no cost: nothing is generated here. Continue saves the place id (and
// the name and category shown) for sign-up and the first campaign. Everything
// fails soft: with no Google key or a failed lookup, the button below still
// goes straight to sign-up.

export function BusinessLookup({ ctaClassName }: { ctaClassName: string }) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<PlaceCandidate[] | null>(null);
  const [preview, setPreview] = useState<PublicPlacePreview | null>(null);

  async function find(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setCandidates(null);
    setPreview(null);
    const query = searchQueryFromInput(input);
    if (!query) {
      setMessage("We could not read that link. Please type your business name and town instead.");
      return;
    }
    setBusy(true);
    track("lookup_started");
    try {
      const { results } = await publicSearchPlaces(query);
      track("lookup_result", { props: { found: results.length > 0 } });
      if (results.length === 0) setMessage("No match on Google. Try the name and town, or continue without it.");
      else if (results.length === 1) await show(results[0]!);
      else setCandidates(results);
    } catch (err) {
      track("lookup_result", { props: { found: false } });
      track("client_error", { props: { where: "lookup", code: errorCode(err) } });
      setMessage(
        err instanceof ApiError && err.code === "rate_limited"
          ? "Lots of searches right now. You can continue and find your business after you sign up."
          : "We could not look that up right now. You can continue and add it after you sign up.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function show(c: PlaceCandidate) {
    setBusy(true);
    setMessage(null);
    try {
      setPreview(await publicPlacePreview(c.placeId));
      setCandidates(null);
    } catch {
      setMessage("We could not load that business. Try again, or continue without it.");
    } finally {
      setBusy(false);
    }
  }

  const category = preview ? categoryForPlace(preview.primaryType) : null;

  function carry() {
    track("lookup_continue");
    if (preview) savePendingPlace({ placeId: preview.placeId, name: preview.name, category });
    router.push("/signup");
  }

  return (
    <div className="mt-7 w-full max-w-xl">
      <form onSubmit={find} className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="bizLookup" className="sr-only">
          Your business name or Google or website link
        </label>
        <input
          id="bizLookup"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={200}
          placeholder="Type your business name or paste your Google/website link"
          className="min-h-12 w-full rounded-xl border border-white/15 bg-white/5 px-4 text-base text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400/60 focus:outline-none focus:ring-1 focus:ring-amber-400/60"
        />
        <button
          type="submit"
          disabled={busy || input.trim().length < 2}
          className="min-h-12 shrink-0 rounded-xl border border-white/20 px-5 text-base font-medium text-zinc-100 hover:bg-white/10 disabled:opacity-50"
        >
          {busy ? "Looking…" : "Find it"}
        </button>
      </form>

      {message && <p className="mt-2 text-sm text-zinc-400">{message}</p>}

      {candidates && (
        <ul className="mt-2 space-y-1">
          {candidates.map((c) => (
            <li key={c.placeId}>
              <button
                type="button"
                disabled={busy}
                onClick={() => show(c)}
                className="w-full rounded-lg border border-white/10 px-3 py-2 text-left hover:border-amber-400/50"
              >
                <span className="block text-sm text-zinc-100">{c.name}</span>
                <span className="block text-xs text-zinc-500">{c.address}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {preview && (
        <div className="mt-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/5 p-4" data-testid="lookup-preview">
          <p className="text-xs tracking-wide text-emerald-200 uppercase">Found you on Google</p>
          <p className="mt-1 text-lg font-semibold text-zinc-100">{preview.name}</p>
          <p className="text-xs text-zinc-400">
            {[category ?? preview.primaryType?.replace(/_/g, " "), preview.address].filter(Boolean).join(" · ")}
          </p>
          {preview.rating !== null && preview.ratingCount !== null && (
            <p className="mt-1 text-sm text-zinc-300">
              ★ {preview.rating.toFixed(1)} on Google ({preview.ratingCount.toLocaleString("en-US")} reviews)
            </p>
          )}
          <div className="mt-3 rounded-xl border border-white/10 bg-zinc-900/60 p-3">
            <p className="text-xs text-zinc-500">A sample of your ad text</p>
            <p className="mt-1 font-medium text-amber-200">{sampleHeadline(preview.name, category)}</p>
          </div>
          <button type="button" onClick={carry} className={`mt-4 w-full ${ctaClassName}`}>
            Continue with {preview.name}
          </button>
          <button type="button" className="mt-2 text-xs text-zinc-400 underline" onClick={() => setPreview(null)}>
            Not this one
          </button>
        </div>
      )}

      <p className="mt-2 text-sm">
        <Link href="/signup" className="inline-flex min-h-11 items-center text-zinc-300 underline hover:text-white">
          I don&apos;t have a website
        </Link>
        <span className="text-zinc-500"> (phone or Facebook only is fine; we build you one)</span>
      </p>
    </div>
  );
}
