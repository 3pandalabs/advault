"use client";

import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { FieldHint, Input, Label } from "@/components/ui/input";
import { BeforeAfterEditor, hasHalfPair } from "@/components/BeforeAfterEditor";
import { BadgePicker } from "@/components/BadgePicker";
import { CategoryExtrasFields, NeighborPriceField } from "@/components/CategoryExtrasFields";
import { BADGE_DETAIL } from "@/lib/categories/badges";
import { EXTRAS_DETAIL } from "@/lib/categories/extras";
import { MAX_PHOTOS, photoTip } from "./constants";
import { isYoutubeLink } from "./validators";
import { useWizard } from "./wizard-state";
import { track } from "@/lib/track";

// Step 2: photos (AdVault makes the video) or your own video, plus the optional extras.
export function StepCreative() {
  const {
    assets,
    baAttested,
    baPairs,
    badgeDraft,
    badgeOpts,
    badgeProblem,
    beforeAfterReady,
    busy,
    canAdvanceFrom2,
    canOwnVideo,
    category,
    customerZipText,
    customerZips,
    extrasAvail,
    extrasDraft,
    extrasError,
    extrasToSave,
    form,
    hasCamera,
    housing,
    isAdmin,
    isListing,
    neighborOffer,
    onPortrait,
    onTeamUpload,
    onUpload,
    peopleIds,
    portrait,
    portraitBusy,
    rightsAttested,
    secondVideoFile,
    selectedAssetIds,
    setBaAttested,
    setBaPairs,
    setBadgeDraft,
    setCustomerZipText,
    setExtrasDraft,
    setForm,
    setNeighborOffer,
    setOrderAsLink,
    setPeopleIds,
    setPortrait,
    setRightsAttested,
    setSecondVideoFile,
    setSource,
    setStep,
    setVideoFile,
    setZipsIntoTargeting,
    showBeforeAfter,
    showExtras,
    source,
    targetZipsError,
    teamIds,
    thumbs,
    toggleAsset,
    uploading,
    useOrderAsLink,
    useVideo,
    videoFile,
    useYoutube,
    videoLimits,
    youtubeUrl,
    setYoutubeUrl,
    zipsIntoTargeting,
  } = useWizard();

  return (
      <>
      {!canOwnVideo && (
        <p className="mb-4 text-sm text-zinc-400">
          Already have a video ad? Email{" "}
          <a href="mailto:3pandas@3pandalabs.com" className="text-amber-300 underline">
            3pandas@3pandalabs.com
          </a>{" "}
          and we&apos;ll help.
        </p>
      )}
      {canOwnVideo && (
        <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Ad video source">
          {(
            [
              ["photos", "Use photos — AdVault makes the video"],
              ["video", "Use my own video"],
              ["youtube", "Use a video already on YouTube"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={source === value}
              onClick={() => {
                if (value === source) return;
                // The rights tick is about one video: ask again for the other.
                setRightsAttested(false);
                setSource(value);
              }}
              className={`rounded-lg border px-4 py-2 text-sm ${
                source === value
                  ? "border-amber-400 bg-amber-400/10 text-amber-200"
                  : "border-white/10 text-zinc-400 hover:border-white/25"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {useYoutube && (
        <Card>
          <CardTitle>Your video on YouTube</CardTitle>
          <CardDescription>
            Your ad runs this same video from your own channel, so new subscribers join your channel. We upload
            and change nothing. It must be public or unlisted.
            {isAdmin ? "" : " AdVault checks every video before it can run, usually within a day."}
          </CardDescription>
          <div className="mt-4">
            <Label htmlFor="youtubeUrl">YouTube link</Label>
            <Input
              id="youtubeUrl"
              value={youtubeUrl}
              onChange={(e) => setYoutubeUrl(e.target.value)}
              placeholder="https://youtu.be/…"
            />
            <FieldHint>
              {youtubeUrl.trim() === "" || isYoutubeLink(youtubeUrl)
                ? "A video or a Short. Not a channel or a playlist."
                : "That doesn't look like a link to one YouTube video."}
            </FieldHint>
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={rightsAttested}
              onChange={(e) => setRightsAttested(e.target.checked)}
            />
            <span>
              I own or have the rights to everything in this video, including the music. No
              copyrighted music.
            </span>
          </label>
        </Card>
      )}

      {useVideo && !useYoutube && (
        <Card>
          <CardTitle>Upload the finished ad video</CardTitle>
          <CardDescription>
            One MP4, vertical (9:16) or wide (16:9): we make the other shape for you. At least 720p,{" "}
            {videoLimits.minSeconds}–{videoLimits.maxSeconds} seconds, up to 200 MB. AdVault makes no
            videos for this campaign.
            {isAdmin
              ? " As an admin, your upload is approved straight away and published to YouTube."
              : " AdVault reviews every uploaded video before it can run, usually within a day; Launch unlocks once it's approved. Google reviews the ad again after launch."}
          </CardDescription>
          <label className="mt-4 flex items-start gap-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={rightsAttested}
              onChange={(e) => setRightsAttested(e.target.checked)}
            />
            <span>
              I own or have the rights to everything in this video, including the music. No
              copyrighted music.
            </span>
          </label>
          <div className="mt-5">
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
              <input
                type="file"
                accept="video/mp4"
                className="hidden"
                onChange={(e) => setVideoFile(e.target.files?.[0] ?? null)}
              />
              {videoFile ? "Choose a different video" : "Choose video"}
            </label>
            {videoFile && (
              <p className="mt-3 text-sm text-zinc-300">
                {videoFile.name} · {(videoFile.size / (1024 * 1024)).toFixed(1)} MB
              </p>
            )}
          </div>
          {videoFile && (
            <div className="mt-5 rounded-md border border-white/10 p-3">
              <p className="text-sm text-zinc-200">Your video in the other shape (optional)</p>
              <p className="mt-1 text-xs text-zinc-400">
                Vertical 9:16 for Shorts and widescreen 16:9 for YouTube. If you skip it, we make the other shape
                from your video.
              </p>
              <label className="mt-3 inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
                <input
                  type="file"
                  accept="video/mp4"
                  className="hidden"
                  onChange={(e) => setSecondVideoFile(e.target.files?.[0] ?? null)}
                />
                {secondVideoFile ? "Choose a different video" : "Add the other shape"}
              </label>
              {secondVideoFile && (
                <p className="mt-2 text-sm text-zinc-300">
                  {secondVideoFile.name} · {(secondVideoFile.size / (1024 * 1024)).toFixed(1)} MB{" "}
                  <button type="button" className="ml-2 text-xs underline" onClick={() => setSecondVideoFile(null)}>
                    Remove
                  </button>
                </p>
              )}
            </div>
          )}
        </Card>
      )}

      {!useVideo && (
        <Card>
          <CardTitle>{isListing ? "Photos of the home" : housing ? "Photos of your work" : "Photos of your business"}</CardTitle>
          <CardDescription>
            Three to five works best. These become the scenes in your ad, so pick shots you
            would show a customer.
          </CardDescription>
          <p className="mt-3 rounded-lg border border-amber-400/20 bg-amber-400/5 px-3 py-2 text-sm text-zinc-300">
            <span className="font-medium text-amber-300">{housing ? "What to show." : "Include people."}</span>{" "}
            {photoTip(category)}
            {housing ? "" : " Ads with real people from your business feel alive: we animate those photos first."}
          </p>

          <div className="mt-5 flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={onUpload}
                disabled={uploading}
              />
              {uploading ? "Uploading…" : "Choose photos"}
            </label>
            {/* Phones only: capture opens the rear camera directly (Chrome asks
                for camera permission the first time, in the Android app too).
                On a desktop it would just open the same file picker twice. */}
            {hasCamera && (
              <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
                <input
                  type="file"
                  accept="image/jpeg"
                  capture="environment"
                  className="hidden"
                  onChange={onUpload}
                  disabled={uploading}
                />
                Take photo
              </label>
            )}
          </div>
          <div>
            {/* AVIF is deliberately absent from the accept list: the renderer's
                alpine ffmpeg has no AVIF decoder, so it would upload cleanly
                and then fail at encode time. */}
            <FieldHint>JPEG, PNG or WebP. Up to {MAX_PHOTOS} photos per ad.</FieldHint>
          </div>

          {assets.length > 0 && (
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {assets.filter((a) => !teamIds.includes(a.id)).map((asset) => {
                const index = selectedAssetIds.indexOf(asset.id);
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => toggleAsset(asset.id)}
                    className={`relative aspect-square overflow-hidden rounded-lg border-2 transition-colors ${
                      index >= 0 ? "border-amber-400" : "border-white/10 hover:border-white/25"
                    }`}
                  >
                    {thumbs[asset.id] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={thumbs[asset.id]}
                        alt={asset.originalFilename ?? "Uploaded photo"}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="flex h-full items-center justify-center text-xs text-zinc-600">
                        …
                      </span>
                    )}
                    {index >= 0 && (
                      <span className="absolute top-1 left-1 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-xs font-semibold text-zinc-950">
                        {index + 1}
                      </span>
                    )}
                    {index >= 0 && (
                      <span
                        role="checkbox"
                        aria-checked={peopleIds.includes(asset.id)}
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPeopleIds((p) => (p.includes(asset.id) ? p.filter((x) => x !== asset.id) : [...p, asset.id]));
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== " " && e.key !== "Enter") return;
                          e.preventDefault();
                          e.stopPropagation();
                          setPeopleIds((p) => (p.includes(asset.id) ? p.filter((x) => x !== asset.id) : [...p, asset.id]));
                        }}
                        className={`absolute bottom-1 left-1 right-1 rounded-md px-2 py-1 text-center text-[11px] font-medium ${
                          peopleIds.includes(asset.id) ? "bg-amber-400 text-zinc-950" : "bg-black/70 text-zinc-200 hover:bg-black/85"
                        }`}
                      >
                        {peopleIds.includes(asset.id) ? "✓ People in it" : "People in it?"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <p className="mt-4 text-xs text-zinc-500">
            Selected photos play in the order you picked them. Tap &quot;People in it?&quot; on
            any that show people.
          </p>

          <div className="mt-8 border-t border-white/10 pt-6">
            <h3 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
              {housing ? "Your photo" : "You and your team"}
              <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                Highly recommended
              </span>
            </h3>
            <p className="mt-1 text-sm text-zinc-400">
              {housing
                ? "A clear photo of you, the agent. It closes the ad next to your call to action: people call a face they recognise."
                : "Real people make a local ad. A photo of you, your staff at work, or a happy customer (with their permission). We animate these first."}
            </p>
            {housing ? (
              <div className="mt-3 flex items-center gap-3">
                {portrait ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={portrait.url} alt="Your photo" className="h-20 w-20 rounded-full object-cover ring-2 ring-amber-400" />
                ) : (
                  <span className="flex h-20 w-20 items-center justify-center rounded-full border border-dashed border-white/20 text-xs text-zinc-500">
                    You
                  </span>
                )}
                <label className="inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={onPortrait} disabled={portraitBusy} />
                  {portraitBusy ? "Uploading…" : portrait ? "Change photo" : "Add your photo"}
                </label>
                {portrait && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setPortrait(null)}>
                    Remove
                  </Button>
                )}
              </div>
            ) : (
              <>
                <label className="mt-3 inline-flex cursor-pointer items-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10">
                  <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={onTeamUpload} disabled={uploading} />
                  {uploading ? "Uploading…" : "Add photos of people"}
                </label>
                {teamIds.length > 0 && (
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {assets.filter((a) => teamIds.includes(a.id)).map((asset) => {
                      const index = selectedAssetIds.indexOf(asset.id);
                      return (
                        <button
                          key={asset.id}
                          type="button"
                          onClick={() => toggleAsset(asset.id)}
                          className={`relative aspect-square overflow-hidden rounded-lg border-2 transition-colors ${
                            index >= 0 ? "border-amber-400" : "border-white/10 hover:border-white/25"
                          }`}
                        >
                          {thumbs[asset.id] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={thumbs[asset.id]} alt={asset.originalFilename ?? "Photo of people"} className="h-full w-full object-cover" />
                          ) : (
                            <span className="flex h-full items-center justify-center text-xs text-zinc-600">…</span>
                          )}
                          {index >= 0 && (
                            <span className="absolute top-1 left-1 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-xs font-semibold text-zinc-950">
                              {index + 1}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {showBeforeAfter && (
            <div className="mt-8 border-t border-white/10 pt-6">
              <h3 className="flex items-center gap-2 text-base font-semibold text-zinc-100">
                Show your work: before &amp; after
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-300">
                  Optional
                </span>
              </h3>
              <p className="mt-1 text-sm text-zinc-400">
                Up to two jobs: a photo from before you started and one of the finished work, taken from about the same
                spot. Your ad shows the before, then wipes to the after. These photos are used exactly as you took them:
                no touch-ups and no animation.
              </p>
              <BeforeAfterEditor
                pairs={baPairs}
                attested={baAttested}
                onChange={(p, a) => {
                  setBaPairs(p);
                  setBaAttested(a);
                }}
                disabled={busy}
              />
              {!beforeAfterReady && (
                <p className="mt-2 text-sm text-amber-300">
                  {hasHalfPair(baPairs)
                    ? "Each job needs both a before and an after photo (or remove it)."
                    : "Tick the box to confirm these are real photos of your own work."}
                </p>
              )}
            </div>
          )}
        </Card>
      )}

      {showExtras && (
        <Card className="mb-4">
          <CardTitle>Make your ad stronger (optional)</CardTitle>
          <CardDescription>Add only what is true. Skip anything you like: your ad works without it.</CardDescription>

          {badgeOpts.length > 0 && (
            <div className="mt-5">
              <h3 className="text-base font-semibold text-zinc-100">Badges</h3>
              <p className="mt-1 mb-3 text-sm text-zinc-400">Show customers why they can trust you.</p>
              <BadgePicker options={badgeOpts} value={badgeDraft} onChange={setBadgeDraft} disabled={busy} />
              {badgeProblem && <p className="mt-2 text-sm text-amber-300">{BADGE_DETAIL[badgeProblem]}</p>}
            </div>
          )}

          {extrasAvail.length > 0 && (
            <div className={badgeOpts.length > 0 ? "mt-6 border-t border-white/10 pt-6" : "mt-5"}>
              <CategoryExtrasFields
                available={extrasAvail}
                value={extrasDraft}
                onChange={setExtrasDraft}
                photos={selectedAssetIds.map((id) => ({
                  id,
                  url: thumbs[id],
                  label: assets.find((a) => a.id === id)?.originalFilename ?? undefined,
                }))}
                zipText={customerZipText}
                onZipText={setCustomerZipText}
                disabled={busy}
                orderUrlAction={
                  extrasToSave.orderUrl && !extrasError ? (
                    <label className="flex items-start gap-2 text-sm text-zinc-300">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={useOrderAsLink}
                        onChange={(e) => setOrderAsLink(e.target.checked)}
                        disabled={busy}
                      />
                      <span>Send people from my ad to this link</span>
                    </label>
                  ) : null
                }
                zipsAction={
                  <>
                    {customerZips.length > 0 && (
                      <label className="flex items-start gap-2 text-sm text-zinc-300">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={zipsIntoTargeting}
                          onChange={(e) => setZipsIntoTargeting(e.target.checked)}
                          disabled={busy}
                        />
                        <span>Also show my ad in these ZIP codes</span>
                      </label>
                    )}
                    <NeighborPriceField
                      disabled={busy}
                      onUse={(text) => {
                        setForm((f) => ({ ...f, offerDetails: text }));
                        setNeighborOffer(text);
                      }}
                    />
                    {neighborOffer && form.offerDetails === neighborOffer && (
                      <p className="text-xs text-emerald-300">Your offer now reads like this.</p>
                    )}
                  </>
                }
              />
              {extrasError && <p className="mt-2 text-sm text-amber-300">{EXTRAS_DETAIL[extrasError]}</p>}
              {targetZipsError && <p className="mt-2 text-sm text-amber-300">{targetZipsError}</p>}
            </div>
          )}
        </Card>
      )}

      <div className="mt-6 flex justify-between">
        <Button variant="ghost" onClick={() => setStep(1)}>
          Back
        </Button>
        {/* A disabled button gets no click, so the wrapper reports a tap on it (what blocked them: coarse field only). */}
        <span className="contents" onClick={() => !canAdvanceFrom2 && track("wizard_validation_blocked", { step: 2, props: { field: "photos_or_video" } })}>
          <Button
            onClick={() => {
              track("wizard_step_next", { step: 2 });
              setStep(3);
            }}
            disabled={!canAdvanceFrom2}
          >
            Continue
          </Button>
        </span>
      </div>
      </>
  );
}
