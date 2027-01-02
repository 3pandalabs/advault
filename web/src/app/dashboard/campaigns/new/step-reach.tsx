"use client";

import { INDIA_MAX_DAILY_BUDGET_INR, INDIA_MIN_DAILY_BUDGET_INR, inr, monthlyEquivalentInr } from "@/lib/india";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { FieldHint, Input, Label, Textarea } from "@/components/ui/input";
import { TopUpPicker } from "@/components/TopUpPicker";
import { MetaPlatformPicker } from "@/components/MetaPlatformPicker";
import { AudienceFiltersEditor, HOUSING_NOTICE } from "@/components/AudienceFiltersEditor";
import { AUDIENCE_FILTERS_ENABLED } from "@/lib/audience";
import { COUNTRY_CODES, TARGET_COUNTRIES, type TargetCountry } from "@/lib/countries";
import { useWizard } from "./wizard-state";
import { track } from "@/lib/track";

// Step 3: where the ad shows (ZIP/PIN, or a radius around a listing), the budget and who sees it.
export function StepReach() {
  const {
    audienceFilters,
    budgetOutOfRange,
    canAdvanceFrom3,
    canOwnVideo,
    country,
    form,
    housing,
    invalidZips,
    isIndia,
    mixedCountries,
    platform,
    setAudienceFilters,
    setCountry,
    setField,
    setPlatform,
    setStep,
    setTopupCents,
    setVoiceLanguage,
    targetZipsError,
    topupCents,
    voiceLanguage,
    wholeCountry,
    zipCodes,
  } = useWizard();

  return (
      <>
        <MetaPlatformPicker value={platform} onChange={setPlatform} />
        <Card>
          <CardTitle>Where should this run, and for how much?</CardTitle>
          <CardDescription>
            {wholeCountry
              ? "Anyone in this country can see the ad. Best for a YouTube channel or an app, not a local shop."
              : "Only people in these areas will see the ad, so none of your budget reaches anyone who cannot become a customer."}
          </CardDescription>

          <div className="mt-5 space-y-4">
            {canOwnVideo && !housing && (
              <div>
                <Label htmlFor="country">Area</Label>
                <select
                  id="country"
                  value={country}
                  onChange={(e) => setCountry(e.target.value as TargetCountry | "")}
                  className="mt-1.5 h-10 w-full rounded-lg border border-white/15 bg-white/5 px-3 text-sm text-zinc-100"
                >
                  <option value="" className="bg-zinc-900">Near my business (ZIP or PIN codes)</option>
                  {COUNTRY_CODES.map((c) => (
                    <option key={c} value={c} className="bg-zinc-900">
                      All of {TARGET_COUNTRIES[c]}
                    </option>
                  ))}
                </select>
                {wholeCountry && platform !== "youtube" && (
                  <p className="mt-1.5 text-xs text-amber-300">
                    Whole-country ads run on YouTube only for now. Facebook and Instagram still need ZIP codes.
                  </p>
                )}
              </div>
            )}

            {!housing && !wholeCountry && (
            <div>
              <Label htmlFor="zipInput">Target ZIP or PIN codes</Label>
              <Textarea
                id="zipInput"
                value={form.zipInput}
                onChange={setField("zipInput")}
                placeholder="94110, 94103 — or 560038, 560008"
                className="min-h-20"
              />
              {invalidZips.length > 0 ? (
                <p className="mt-1.5 text-xs text-red-300">
                  Not a 5-digit US ZIP or 6-digit Indian PIN code: {invalidZips.join(", ")}
                </p>
              ) : mixedCountries ? (
                <p className="mt-1.5 text-xs text-red-300">
                  Use either US ZIP codes or Indian PIN codes in one campaign, not both.
                </p>
              ) : (
                <FieldHint>
                  {zipCodes.length > 0
                    ? `${zipCodes.length} ${zipCodes[0].length === 6 ? "PIN" : "ZIP"} code${zipCodes.length === 1 ? "" : "s"}`
                    : "5-digit US ZIP or 6-digit Indian PIN. Separate with commas or spaces."}
                </FieldHint>
              )}
            </div>
            )}

            {!wholeCountry && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="radiusMiles">Radius (miles)</Label>
                <Input
                  id="radiusMiles"
                  type="number"
                  min={1}
                  max={50}
                  value={form.radiusMiles}
                  onChange={setField("radiusMiles")}
                />
                <FieldHint>
                  {housing
                    ? "How far around the listing to reach. Max 50."
                    : "How far around those codes to reach. Max 50."}
                </FieldHint>
              </div>
            </div>
            )}

            {isIndia ? (
              <div className="space-y-4 rounded-lg border border-sky-400/30 bg-sky-400/10 p-4">
                <p className="text-sm font-medium text-sky-100">India pilot (admin preview): free, you pay Google directly</p>
                <div>
                  <Label htmlFor="dailyBudgetInr">Daily budget (Rs)</Label>
                  <Input
                    id="dailyBudgetInr"
                    inputMode="numeric"
                    value={form.dailyBudget}
                    onChange={setField("dailyBudget")}
                  />
                  <FieldHint>
                    {budgetOutOfRange
                      ? `Between ${inr(INDIA_MIN_DAILY_BUDGET_INR)} and ${inr(INDIA_MAX_DAILY_BUDGET_INR)} a day.`
                      : `About ${inr(monthlyEquivalentInr(Number(form.dailyBudget) || 0))} a month. Minimum ${inr(INDIA_MIN_DAILY_BUDGET_INR)} a day. AdVault charges nothing; your own card pays Google.`}
                  </FieldHint>
                </div>
                <div>
                  <Label htmlFor="voiceLanguage">Voiceover language</Label>
                  <select
                    id="voiceLanguage"
                    value={voiceLanguage}
                    onChange={(e) => setVoiceLanguage(e.target.value as "en-IN" | "hi" | "te")}
                    className="mt-1.5 h-10 w-full rounded-lg border border-white/15 bg-white/5 px-3 text-sm text-zinc-100"
                  >
                    <option value="en-IN">English</option>
                    <option value="hi">Hindi (pending: needs native review)</option>
                    <option value="te">Telugu (pending: needs native review)</option>
                  </select>
                  <FieldHint>Hindi and Telugu voiceovers are not generated yet. Choosing one only records the request.</FieldHint>
                </div>
              </div>
            ) : (
            <div>
              <Label>Choose your monthly ad budget</Label>
              <div className="mt-1.5">
                <TopUpPicker
                  mode="choose"
                  currency="USD"
                  value={topupCents}
                  onChange={setTopupCents}
                />
              </div>
            </div>
            )}

            {/* Parked for shops; our own accounts need age and language. */}
            {AUDIENCE_FILTERS_ENABLED || canOwnVideo ? (
              <AudienceFiltersEditor
                value={audienceFilters}
                onChange={setAudienceFilters}
                housing={housing}
              />
            ) : (
              housing && (
                <p className="rounded-lg border border-sky-400/30 bg-sky-400/10 px-3 py-2 text-xs text-sky-200">
                  {HOUSING_NOTICE}
                </p>
              )
            )}
          </div>
          {targetZipsError && !wholeCountry && <p className="mt-3 text-sm text-amber-300">{targetZipsError}</p>}

          <div className="mt-6 flex justify-between">
            <Button variant="ghost" onClick={() => setStep(2)}>
              Back
            </Button>
            {/* A disabled button gets no click, so the wrapper reports a tap on it (what blocked them: coarse field only). */}
            <span className="contents" onClick={() => !canAdvanceFrom3 && track("wizard_validation_blocked", { step: 3, props: { field: "area_or_budget" } })}>
              <Button
                onClick={() => {
                  track("wizard_step_next", { step: 3 });
                  setStep(4);
                }}
                disabled={!canAdvanceFrom3}
              >
                Continue
              </Button>
            </span>
          </div>
        </Card>
      </>
  );
}
