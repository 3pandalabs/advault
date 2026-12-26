"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, register, setTokens } from "@/lib/api/browser";
import { errorCode, track } from "@/lib/track";
import { Button } from "@/components/ui/button";
import { FieldHint, Input, Label } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { WordmarkName, WordmarkTag } from "@/components/Wordmark";
import { CATEGORIES } from "@/lib/audience";
import { TERMS_VERSION } from "@/lib/compliance/texts";
import { rememberedAdCampaignId, rememberedGclid } from "@/lib/adAttribution";
import { trackCompleteRegistration } from "@/lib/metaPixel";
import { rememberedUtm } from "@/lib/utmAttribution";
import { currentReferralCode } from "@/components/ReferralCapture";
import { deviceId, storedAmbassadorCode } from "@/lib/ambassador";
import { OptInCheckbox, PhoneFields } from "@/components/WhatsAppOptIn";
import { WHATSAPP_UI_ENABLED } from "@/lib/whatsappUi";
import { readPendingPlace } from "@/lib/pendingPlace";
import { DEFAULT_COUNTRY_CODE, composePhone, looksLikePhone } from "@/lib/phone";

// Business name and category are collected here rather than later because both
// feed the ad script directly — asking for them up front means the first
// campaign's copy is already personalised instead of generic. The list is
// shared with the campaign wizard (lib/audience.ts) because "Real estate"
// switches on the US housing-ads targeting rules there.

export default function SignupPage() {
  const router = useRouter();
  // India pilot: the page they sign up on fixes the account's region for good.
  // Sent only from /in/*; the API ignores it unless the pilot is on.
  const onIndiaPage = (usePathname() ?? "").startsWith("/in/");
  const [form, setForm] = useState({
    email: "",
    password: "",
    businessName: "",
    businessCategory: CATEGORIES[0] as string,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A business picked on the landing page (lib/pendingPlace): prefill name and
  // category once, without overwriting anything already typed.
  useEffect(() => {
    const p = readPendingPlace();
    if (!p) return;
    const cat = CATEGORIES.find((c) => c === p.category);
    // sessionStorage is not readable during server render, so this has to run after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setForm((f) => ({ ...f, businessName: f.businessName || p.name, businessCategory: cat ?? f.businessCategory }));
  }, []);
  // Explicit Terms acceptance (2026-11-20): recorded in terms_acceptances with
  // the version, IP and user agent (api lib/compliance).
  const [agreed, setAgreed] = useState(false);
  // Optional WhatsApp number (api migration 0048). The opt-in is unticked by
  // default and needs a number; a number may be saved without it.
  const [countryCode, setCountryCode] = useState(DEFAULT_COUNTRY_CODE);
  const [mobile, setMobile] = useState("");
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!agreed) return;
    const phone = composePhone(countryCode, mobile);
    if (phone && !looksLikePhone(phone)) {
      setError("That mobile number doesn't look right. Include the country code, for example +1 (201) 555-0123.");
      return;
    }
    if (whatsappOptIn && !phone) {
      setError("Add your mobile number for WhatsApp, or untick the WhatsApp box.");
      return;
    }
    setBusy(true);
    setError(null);
    track("signup_submitted");
    try {
      // termsVersion: the version this checkbox showed (POST /auth/register).
      // adCampaignId: the ad that brought this browser here, last 30 days.
      const input = {
        ...form,
        termsVersion: TERMS_VERSION,
        adCampaignId: rememberedAdCampaignId(),
        gclid: rememberedGclid(),
        // utm: first-touch utm tags, last 30 days (lib/utmAttribution, api migration 0057).
        utm: rememberedUtm(),
        // referralCode: the partner link that brought this browser here (3pl_ref cookie, 60 days).
        referralCode: currentReferralCode(),
        // ref + deviceId: ambassador program (av_ref cookie, 30 days; random device id, stored hashed). The user gets no reward.
        ref: storedAmbassadorCode() ?? undefined,
        deviceId: deviceId(),
        ...(phone ? { phone, whatsappOptIn } : {}),
        ...(onIndiaPage ? { region: "IN" as const } : {}),
      };
      const tokens = await register(input);
      setTokens(tokens.accessToken, tokens.refreshToken);
      trackCompleteRegistration(); // Meta Pixel, only if enabled + allowed; no data sent with it
      // Straight to making the first ad. The Google Ads account (and its
      // Mercury card) is created only when the advertiser clicks "Set up my ad
      // account" on the campaign page. Creating it on sign-up meant every
      // sign-up, including Google Play's test robots (test@example.com,
      // 2026-11-22), made a real card and paged ops.
      router.push("/dashboard/campaigns/new");
    } catch (err) {
      track("signup_error", { props: { code: errorCode(err) } });
      setError(
        err instanceof ApiError && err.code === "registration_failed"
          ? "That account could not be created. If you already have one, log in instead."
          : err instanceof ApiError && err.code === "india_pilot_not_open"
            ? "The India pilot is not open for sign-ups yet."
            : err instanceof ApiError && err.code === "invalid_phone"
            ? "That mobile number doesn't look right. Include the country code, for example +1 (201) 555-0123."
            : "Could not create your account. Please try again.",
      );
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-md px-6 py-16">
      <div className="mb-8 text-center text-lg font-semibold tracking-tight">
        <Link href="/">
          <WordmarkName />
        </Link>
        <WordmarkTag />
      </div>

      <Card>
        <h1 className="text-xl font-semibold">Create your account</h1>
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div>
            <Label htmlFor="businessName">Business name</Label>
            <Input
              id="businessName"
              required
              placeholder="Mike's Plumbing"
              value={form.businessName}
              onChange={set("businessName")}
            />
            <FieldHint>This is what appears in your ads.</FieldHint>
          </div>

          <div>
            <Label htmlFor="businessCategory">What do you do?</Label>
            <select
              id="businessCategory"
              value={form.businessCategory}
              onChange={set("businessCategory")}
              className="h-10 w-full rounded-lg border border-white/15 bg-white/5 px-3 text-sm text-zinc-100 focus:border-amber-400/60 focus:outline-none focus:ring-1 focus:ring-amber-400/60"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c} className="bg-zinc-900">
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={form.email}
              onChange={set("email")}
            />
          </div>

          <div>
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              value={form.password}
              onChange={set("password")}
            />
            {/* Stated up front because there is no password reset yet — a
                forgotten password currently means a new account. */}
            <FieldHint>
              At least 10 characters. Keep it somewhere safe — password reset is not available
              yet.
            </FieldHint>
          </div>

          {WHATSAPP_UI_ENABLED && (
          <div className="space-y-3">
            <PhoneFields
              idPrefix="signup-mobile"
              countryCode={countryCode}
              number={mobile}
              onCountryCode={setCountryCode}
              onNumber={setMobile}
              label="Mobile number (for WhatsApp, optional)"
            />
            <OptInCheckbox checked={whatsappOptIn} onChange={setWhatsappOptIn} />
          </div>
          )}

          <label className="flex items-start gap-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              required
              className="mt-1 h-4 w-4 shrink-0 accent-amber-400"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
            />
            <span>
              I agree to the{" "}
              <Link href="/terms" target="_blank" className="text-amber-300 underline">
                Terms of Service
              </Link>{" "}
              and the{" "}
              <Link href="/content-policy" target="_blank" className="text-amber-300 underline">
                Content Policy
              </Link>
              . See how we use your data in the{" "}
              <Link href="/privacy" target="_blank" className="text-amber-300 underline">
                Privacy Policy
              </Link>
              .
            </span>
          </label>

          {error && <p className="text-sm text-red-300">{error}</p>}

          <Button type="submit" className="w-full" disabled={busy || !agreed}>
            {busy ? "Creating account…" : "Create account"}
          </Button>
        </form>
      </Card>

      <p className="mt-6 text-center text-sm text-zinc-400">
        Already have an account?{" "}
        <Link href="/login" className="text-amber-300 hover:underline">
          Log in
        </Link>
      </p>
    </main>
  );
}
