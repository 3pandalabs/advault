"use client";

import { inr } from "@/lib/india";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { PlanPriceLines } from "@/components/PlanPriceLines";
import { AppPaymentsNotice } from "@/components/AppPayments";
import { ScriptProgress } from "../[campaignId]/render-progress";
import { completePairs } from "@/components/BeforeAfterEditor";
import { AttestationChecks } from "@/components/AttestationChecks";
import { WhatsAppPrompt } from "@/components/WhatsAppOptIn";
import { FORMATS } from "./constants";
import { TARGET_COUNTRIES } from "@/lib/countries";
import { FILTER_SECTIONS, filtersForSave, isActive, summarize } from "@/lib/audience";
import { useWizard } from "./wizard-state";

function ReviewRow({
  label,
  step,
  onEdit,
  children,
}: {
  label: string;
  step: number;
  onEdit: (step: number) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <dt className="text-xs font-medium uppercase tracking-wide text-zinc-500">{label}</dt>
        <dd className="mt-1 break-words text-zinc-200">{children}</dd>
      </div>
      <Button type="button" variant="ghost" size="sm" onClick={() => onEdit(step)}>
        Edit
      </Button>
    </div>
  );
}

// Step 4: summary of every choice, the two required ticks, then launch (onFinish).
export function StepReview() {
  const {
    attestation,
    audienceFilters,
    baPairs,
    badgeDraft,
    busy,
    canAdvanceFrom1,
    canAdvanceFrom2,
    canAdvanceFrom3,
    category,
    extrasReady,
    extrasToSave,
    form,
    freeAd,
    housing,
    inApp,
    isAdmin,
    isIndia,
    isSold,
    newAdPrice,
    onFinish,
    place,
    platform,
    portrait,
    secondVideoFile,
    selectedAssetIds,
    setStep,
    setTicks,
    targetZips,
    teamIds,
    testMode,
    ticks,
    topupCents,
    useOrderAsLink,
    useVideo,
    useYoutube,
    videoFile,
    wholeCountry,
    writingSince,
    youtubeUrl,
  } = useWizard();

  return (
      <>
      <Card>
        <CardTitle>Review and launch</CardTitle>
        <CardDescription>
          Check everything, then confirm. Use Edit to change a step. Nothing runs until you launch.
        </CardDescription>
        <dl className="mt-5 divide-y divide-white/10 text-sm">
          <ReviewRow label="Business" step={1} onEdit={setStep}>
            {form.businessName || "—"} · {category || "no category"}
            {place ? " · found on Google" : ""}
            <span className="block text-xs text-zinc-500">Campaign: {form.name || "—"}</span>
          </ReviewRow>
          <ReviewRow label="Your offer" step={1} onEdit={setStep}>
            {form.offerDetails.trim() ? form.offerDetails.trim().slice(0, 160) + (form.offerDetails.trim().length > 160 ? "…" : "") : "None written: the ad will only say your name and what you do."}
            <span className="block text-xs text-zinc-500">
              Button: {form.callToAction || "—"} · Link: {useOrderAsLink ? extrasToSave.orderUrl : form.landingUrl.trim() || "no website yet"}
            </span>
          </ReviewRow>
          {housing && (
            <ReviewRow label="Listing" step={1} onEdit={setStep}>
              {form.realtyType === "agent" ? "Agent ad" : isSold ? "Just sold" : "Listing"} · {form.street}, {form.city} {form.addressState.toUpperCase()} {form.addressZip}
            </ReviewRow>
          )}
          <ReviewRow label={useVideo ? "Video" : "Photos"} step={2} onEdit={setStep}>
            {useYoutube
              ? youtubeUrl.trim() || "No video chosen"
              : useVideo
              ? videoFile
                ? `${videoFile.name}${secondVideoFile ? " + the other shape" : ""}`
                : "No video chosen"
              : `${selectedAssetIds.length} photo${selectedAssetIds.length === 1 ? "" : "s"}${housing && portrait ? " + your photo" : ""}${teamIds.length > 0 ? ` (${teamIds.length} of people)` : ""}`}
            {!useVideo && completePairs(baPairs).length > 0 && (
              <span className="block text-xs text-zinc-500">
                {completePairs(baPairs).length} before &amp; after job{completePairs(baPairs).length === 1 ? "" : "s"}
              </span>
            )}
            {badgeDraft.ids.length > 0 && !useVideo && (
              <span className="block text-xs text-zinc-500">
                {badgeDraft.ids.length} badge{badgeDraft.ids.length === 1 ? "" : "s"}
              </span>
            )}
          </ReviewRow>
          <ReviewRow label="Where" step={3} onEdit={setStep}>
            {wholeCountry ? `All of ${TARGET_COUNTRIES[wholeCountry]}` : housing ? `${form.radiusMiles} miles around the listing` : `${targetZips.length} ${targetZips[0]?.length === 6 ? "PIN" : "ZIP"} code${targetZips.length === 1 ? "" : "s"}, ${form.radiusMiles} miles`}
          </ReviewRow>
          {filtersForSave(audienceFilters, housing) && (
            <ReviewRow label="Who sees it" step={3} onEdit={setStep}>
              {FILTER_SECTIONS.filter((x) => isActive(x.key, audienceFilters))
                .map((x) => `${x.title}: ${summarize(x.key, audienceFilters)}`)
                .join(" · ")}
            </ReviewRow>
          )}
          <ReviewRow label="Budget" step={3} onEdit={setStep}>
            {isIndia ? `${inr(Number(form.dailyBudget) || 0)} a day` : `$${form.dailyBudget} a day`}
            {!isIndia && <span className="block text-xs text-zinc-500">Monthly ad budget chosen: ${(topupCents / 100).toFixed(0)}</span>}
            {platform !== "youtube" && <span className="block text-xs text-zinc-500">Runs on: {platform}</span>}
          </ReviewRow>
        </dl>
        {!canAdvanceFrom1 || !canAdvanceFrom2 || !canAdvanceFrom3 ? (
          <p className="mt-4 text-sm text-amber-300">
            Something above still needs fixing: use Edit on the step that is missing details.
          </p>
        ) : null}
      </Card>

      <Card className="mt-4">
        {useVideo ? (
          <>
            <CardTitle>{useYoutube ? "Your video on YouTube" : "Upload the finished ad video"}</CardTitle>
            <CardDescription>
              AdVault makes no videos for this campaign.
              {useYoutube && isAdmin
                ? " Your ad runs the video from your own channel."
                : isAdmin
                ? " As an admin, your upload is approved straight away and published to YouTube."
                : " AdVault reviews every uploaded video before it can run, usually within a day; Launch unlocks once it&apos;s approved. Google reviews the ad again after launch."}
            </CardDescription>
          </>
        ) : (
          <>
          <CardTitle>Your ad comes in two shapes</CardTitle>
          <CardDescription>
            We make both, at no extra cost. YouTube shows each one where it fits best, so your
            ad can appear in more places for the same budget.
          </CardDescription>

          <ul className="mt-5 space-y-3">
            {FORMATS.map((f) => (
              <li key={f.value} className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
                <span className="block text-sm font-medium text-zinc-100">{f.label}</span>
                <span className="block text-xs text-zinc-500">{f.hint}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-zinc-500">
            The words on screen are written separately for each, because a vertical screen has
            less room for them.
          </p>

          {freeAd ? (
            <p className="mt-5 text-sm text-zinc-400">
              Launch offer: your first ad is free (normally $10).
              We write the script and render your videos. Nothing runs until you launch.
            </p>
          ) : newAdPrice && inApp ? (
            <div className="mt-5 space-y-2 text-sm text-zinc-400">
              <p>We save your campaign now. Making the ad costs {newAdPrice}, including up to two redos.</p>
              <AppPaymentsNotice />
            </div>
          ) : newAdPrice ? (
            <p className="mt-5 text-sm text-zinc-400">
              Making your ad costs {newAdPrice}, including up to two redos. You pay now, then we
              write the script and render your videos. Nothing runs until you launch.
            </p>
          ) : null}
          {newAdPrice && !freeAd && !inApp ? (
            <PlanPriceLines className="mt-4 rounded-lg border border-white/10 p-3" testMode={testMode} />
          ) : null}
          {freeAd || newAdPrice ? null : (
            <p className="mt-5 text-sm text-zinc-400">
              We will write the script and render your videos. Nothing is charged and no ad runs
              until you connect Google Ads and launch — and even then the campaign is created
              paused.
            </p>
          )}

          </>
        )}

          {writingSince !== null && (
            <div className="mt-6">
              <ScriptProgress startedAt={writingSince} />
            </div>
          )}

          {!useVideo && <WhatsAppPrompt className="mt-6" title="Optional: change your offer later from WhatsApp" />}

          <AttestationChecks className="mt-6" value={ticks} onChange={setTicks} disabled={busy} />

                <div className="mt-6 flex justify-between">
          <Button variant="ghost" onClick={() => setStep(3)} disabled={busy}>
            Back
          </Button>
          <Button onClick={onFinish} disabled={busy || !canAdvanceFrom1 || !canAdvanceFrom2 || !canAdvanceFrom3 || !extrasReady || !attestation}>
            {busy
              ? useVideo
                ? useYoutube ? "Creating…" : "Creating and uploading…"
                : "Creating…"
              : useVideo
                ? useYoutube ? "Create campaign" : "Create campaign and upload video"
                : freeAd
                  ? "Make my free ad"
                  : newAdPrice && inApp
                    ? "Save my campaign"
                    : newAdPrice
                      ? `Pay ${newAdPrice} and make my ad`
                      : "Generate my ads"}
          </Button>
        </div>
      </Card>
      </>
  );
}
