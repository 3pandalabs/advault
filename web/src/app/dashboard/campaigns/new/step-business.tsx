"use client";

import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { FieldHint, Input, Label, Textarea } from "@/components/ui/input";
import { SuggestionChips } from "@/components/SuggestionChips";
import { ClaimWarnings } from "@/components/ClaimWarnings";
import { PlanOfferBuilder } from "@/components/PlanOfferBuilder";
import { OfferPresetButtons } from "@/components/OfferPresetButtons";
import { callToActionSuggestions, campaignNameSuggestions } from "@/lib/suggestions";
import { FindOnGoogle } from "@/components/FindOnGoogle";
import { CATEGORIES } from "@/lib/audience";
import { offerExample, offerPlaceholder } from "./constants";
import { useWizard } from "./wizard-state";
import { track } from "@/lib/track";

// Step 1: who the business is, what the ad says, and (real estate) the listing.
export function StepBusiness() {
  const {
    bathsValid,
    bedsValid,
    canAdvanceFrom1,
    category,
    categoryChoice,
    fill,
    fillFromPlace,
    form,
    housing,
    isHome,
    isListing,
    isSold,
    ohValid,
    place,
    profile,
    setCategoryChoice,
    setField,
    setForm,
    setPlace,
    setShowRating,
    setStep,
    showRating,
  } = useWizard();

  return (
      <Card>
        <CardTitle>Tell us about your business</CardTitle>
        <CardDescription>
          Find it on Google to fill most of this in, or type it. This is what your ad is written from.
        </CardDescription>

          <div className="mt-5 space-y-4">
            <div>
              <FindOnGoogle
                initialName={form.businessName || profile.businessName}
                onPick={fillFromPlace}
                picked={place ? { name: place.name, address: place.address } : null}
                onClear={() => {
                  setPlace(null);
                  setShowRating(false);
                }}
              />
              {place?.ratingEligible && place.rating !== null && place.ratingCount !== null && (
                <label className="mt-2 flex items-start gap-2 text-sm text-zinc-300">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 shrink-0 accent-amber-400"
                    checked={showRating}
                    onChange={(e) => setShowRating(e.target.checked)}
                  />
                  <span>
                    Show my Google rating in the ad
                    <span className="block text-xs text-zinc-500">
                      &ldquo;★ {place.rating.toFixed(1)} on Google ({place.ratingCount} reviews)&rdquo;, checked again when
                      your ad is made. Only the stars and the count, never anyone&apos;s review.
                    </span>
                  </span>
                </label>
              )}
            </div>

            <div>
              <Label htmlFor="name">Campaign name</Label>
              <Input id="name" value={form.name} onChange={setField("name")} required />
              <SuggestionChips
                targetId="name"
                fieldLabel="campaign name"
                value={form.name}
                suggestions={campaignNameSuggestions(form.businessName || profile.businessName)}
                onPick={fill("name")}
              />
              <FieldHint>Only you see this.</FieldHint>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="businessName">Business name</Label>
                <Input id="businessName" value={form.businessName} onChange={setField("businessName")} />
                <SuggestionChips
                  targetId="businessName"
                  fieldLabel="business name"
                  value={form.businessName}
                  suggestions={[profile.businessName]}
                  onPick={fill("businessName")}
                />
              </div>
              <div>
                <Label htmlFor="categoryChoice">Category</Label>
                <select
                  id="categoryChoice"
                  value={categoryChoice}
                  onChange={(e) => setCategoryChoice(e.target.value)}
                  className="h-10 w-full rounded-lg border border-white/15 bg-white/5 px-3 text-sm text-zinc-100 focus:border-amber-400/60 focus:outline-none focus:ring-1 focus:ring-amber-400/60"
                >
                  <option value="" className="bg-zinc-900">
                    Choose…
                  </option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c} className="bg-zinc-900">
                      {c === "Real estate" ? "Real estate (agent, listings, open house)" : c}
                    </option>
                  ))}
                </select>
                {categoryChoice === "Other" && (
                  <Input
                    id="businessCategory"
                    aria-label="Your category"
                    className="mt-2"
                    value={form.businessCategory}
                    onChange={setField("businessCategory")}
                    placeholder="Pet grooming"
                    maxLength={80}
                  />
                )}
                {categoryChoice === "Other" && (
                  <SuggestionChips
                    targetId="businessCategory"
                    fieldLabel="your category"
                    value={form.businessCategory}
                    suggestions={[profile.customCategory]}
                    onPick={fill("businessCategory")}
                  />
                )}
              </div>
            </div>

            {housing && (
              <div>
                <Label>What is this ad for?</Label>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {[
                    { v: "listing", t: "A listing or open house", h: "One home for sale: the address, price and open house time are in the ad." },
                    { v: "agent", t: "Me, as an agent", h: "Promote yourself and the area you serve, not one home." },
                    { v: "sold", t: "Just sold", h: "A home you just sold: shows the neighbors you get results. No open house." },
                  ].map((o) => (
                    <label
                      key={o.v}
                      className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${form.realtyType === o.v ? "border-amber-400/70 bg-amber-400/5" : "border-white/15 bg-white/[0.02] hover:border-white/25"}`}
                    >
                      <input
                        type="radio"
                        name="realtyType"
                        value={o.v}
                        checked={form.realtyType === o.v}
                        onChange={() => setForm((f) => ({ ...f, realtyType: o.v }))}
                        className="mt-1 accent-amber-400"
                      />
                      <span>
                        <span className="block text-sm font-medium text-zinc-100">{o.t}</span>
                        <span className="block text-xs text-zinc-500">{o.h}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {housing && (
              <div>
                <Label htmlFor="street">{isListing ? "Listing address" : isSold ? "Address of the home you sold" : "Office address, or the center of the area you serve"}</Label>
                <FieldHint>
                  Housing ads in the US can&apos;t target ZIP codes (Google policy), so we show
                  your ad to people within the radius below of this address.
                  {isHome ? " The street is said in the ad." : " Only the city appears in the ad."}
                </FieldHint>
                <div className="mt-2 grid gap-2 sm:grid-cols-6">
                  <Input
                    id="street"
                    className="sm:col-span-6"
                    placeholder="123 Main St"
                    value={form.street}
                    onChange={setField("street")}
                    maxLength={200}
                  />
                  <Input
                    aria-label="City"
                    className="sm:col-span-3"
                    placeholder="City"
                    value={form.city}
                    onChange={setField("city")}
                    maxLength={100}
                  />
                  <Input
                    aria-label="State"
                    className="sm:col-span-1"
                    placeholder="TX"
                    maxLength={2}
                    value={form.addressState}
                    onChange={setField("addressState")}
                  />
                  <Input
                    aria-label="ZIP"
                    className="sm:col-span-2"
                    placeholder="78701"
                    inputMode="numeric"
                    maxLength={5}
                    value={form.addressZip}
                    onChange={setField("addressZip")}
                  />
                </div>
                {isHome && (
                  <>
                    <div className="mt-4 grid gap-2 sm:grid-cols-3">
                      <div>
                        <Label htmlFor="price">Price</Label>
                        <Input id="price" placeholder="$489,000" maxLength={20} value={form.price} onChange={setField("price")} />
                      </div>
                      <div>
                        <Label htmlFor="beds">Bedrooms</Label>
                        <Input id="beds" inputMode="numeric" placeholder="3" maxLength={2} value={form.beds} onChange={setField("beds")} />
                      </div>
                      <div>
                        <Label htmlFor="baths">Bathrooms</Label>
                        <Input id="baths" inputMode="decimal" placeholder="2.5" maxLength={4} value={form.baths} onChange={setField("baths")} />
                      </div>
                    </div>
                    {(!bedsValid || !bathsValid) && (
                      <p className="mt-1.5 text-xs text-red-300">Bedrooms is a whole number; bathrooms can end in .5.</p>
                    )}
                    {isListing && (
                    <div className="mt-4">
                      <Label htmlFor="ohDate">Open house (optional)</Label>
                      <div className="mt-2 grid gap-2 sm:grid-cols-3">
                        <Input id="ohDate" type="date" aria-label="Open house date" value={form.ohDate} onChange={setField("ohDate")} />
                        <Input type="time" aria-label="Starts" value={form.ohStart} onChange={setField("ohStart")} />
                        <Input type="time" aria-label="Ends" value={form.ohEnd} onChange={setField("ohEnd")} />
                      </div>
                      {ohValid ? (
                        <FieldHint>
                          Date, start and end. The ad says it, for example &quot;Open house Sunday, 1–4 PM&quot;. With an
                          open house, your ad stops by itself at the end of that day.
                        </FieldHint>
                      ) : (
                        <p className="mt-1.5 text-xs text-red-300">Fill in the date, start and end, with the end after the start.</p>
                      )}
                    </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div>
              <Label htmlFor="landingUrl">Your website (optional)</Label>
              <Input
                id="landingUrl"
                type="url"
                placeholder="https://mikesplumbing.com"
                value={form.landingUrl}
                onChange={setField("landingUrl")}
              />
              <FieldHint>
                Optional. YouTube needs a website link before your ad goes live. No website yet? Don&apos;t
                worry, we&apos;ve got you covered: we can make you one in minutes, with no hassle and at almost no cost.
              </FieldHint>
            </div>

            <div>
              <Label htmlFor="callToAction">Call to action</Label>
              <Input
                id="callToAction"
                maxLength={40}
                value={form.callToAction}
                onChange={setField("callToAction")}
              />
              <SuggestionChips
                targetId="callToAction"
                fieldLabel="call to action"
                value={form.callToAction}
                suggestions={callToActionSuggestions(category, isListing)}
                onPick={fill("callToAction")}
              />
            </div>

            <div>
              <Label htmlFor="offerDetails" className="flex items-center gap-2">
                Your offer and what makes you different
                <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                  Highly recommended
                </span>
              </Label>
              <Textarea
                id="offerDetails"
                maxLength={2000}
                value={form.offerDetails}
                onChange={setField("offerDetails")}
                placeholder={offerPlaceholder(category, isListing)}
                // Tab on the empty box takes the suggested text (like a
                // code-editor suggestion); the chip below does the same on
                // a phone, which has no Tab key.
                onKeyDown={(e) => {
                  const example = offerExample(category, isListing);
                  if (e.key === "Tab" && !e.shiftKey && example && form.offerDetails.trim() === "") {
                    e.preventDefault();
                    setForm((f) => ({ ...f, offerDetails: example }));
                  }
                }}
                className="min-h-24"
              />
              <SuggestionChips
                targetId="offerDetails"
                fieldLabel="offer"
                value={form.offerDetails}
                suggestions={[offerExample(category, isListing)]}
                onPick={fill("offerDetails")}
              />
              <OfferPresetButtons
                category={category}
                onPick={(p) => setForm((f) => ({ ...f, offerDetails: p.offer, callToAction: p.callToAction }))}
              />
              <PlanOfferBuilder
                category={category}
                currencyCode="USD"
                onUse={(text) => setForm((f) => ({ ...f, offerDetails: text }))}
              />
              <ClaimWarnings category={category} text={form.offerDetails} />
              {form.offerDetails.trim() !== "" && form.offerDetails === offerExample(category, isListing) ? (
                <p className="mt-1.5 text-xs text-amber-300/90">
                  This is our example. Change the prices and details so every word is true for your
                  business: your ad will say exactly this.
                </p>
              ) : form.offerDetails.trim() === "" ? (
                <p className="mt-1.5 text-xs text-amber-300/90">
                  This is what your ad says. Leave it empty and the ad can only say your name and
                  what you do: no price, no deal, no reason to call you today. A price or discount
                  appears in the ad only if you write it here.
                </p>
              ) : (
                <FieldHint>
                  Used to write the script. Only include things that are true: your ad is a public
                  statement about your business.
                </FieldHint>
              )}
            </div>
          </div>

          <div className="mt-6 flex justify-end">
            {/* A disabled button gets no click, so the wrapper reports a tap on it (what blocked them: coarse field only). */}
            <span className="contents" onClick={() => !canAdvanceFrom1 && track("wizard_validation_blocked", { step: 1, props: { field: "business_details" } })}>
              <Button
                onClick={() => {
                  track("wizard_step_next", { step: 1 });
                  setStep(2);
                }}
                disabled={!canAdvanceFrom1}
              >
                Continue
              </Button>
            </span>
          </div>
        </Card>
  );
}
