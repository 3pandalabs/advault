# India pilot, step 1 (admin-only preview)

Status: built 2026-12-16, behind `INDIA_PILOT_MODE=off|admin` (default off). Nothing here is live for customers.
Step 1 = a FREE pilot: `billing_mode=customer` (the advertiser's own card pays Google directly, Google India
bills them GST on spend). AdVault charges nothing: no plan fee, no per-ad fee, no website fee, no Stripe /
Razorpay / Paddle / Play. Ad budget never passes through AdVault in India. Step 2 (Razorpay / merchant of
record) is NOT built.

## Flags

| Where | Variable | Values | Effect |
|---|---|---|---|
| API (Coolify `advault-api`) | `INDIA_PILOT_MODE` | `off` (default), `admin` | Authoritative gate. `off`: `/india-pilot/status` says `enabled:false`, `/admin/india-pilot*` 404, no account can become region IN. |
| API | `INDIA_MIN_DAILY_BUDGET_INR` | whole rupees, default `150` | The India daily floor. Also the constant `DEFAULT_INDIA_MIN_DAILY_BUDGET_INR` in `api/src/lib/india/env.ts`; web mirror `INDIA_MIN_DAILY_BUDGET_INR` in `web/src/lib/india.ts`. |
| Web build | `NEXT_PUBLIC_INDIA_PILOT_MODE` | `off` (default), `admin` | Build-time prefilter. `off`: web code makes no request, sets no cookie, renders no banner/toggle/hreflang; `/in/*` shows the US site. |

Gate order mirrors Meta ads: signed in, role read from the DATABASE, then the mode. Allowed callers: an admin
(including one acting as a customer) and an admin's own test customers (`users.test_owner_id`), only in mode
`admin`. Customers, logged-out visitors and Googlebot get the normal US site (`/in/*` client-redirects to `/`,
is `noindex`, is not in the sitemap; no hreflang, no banner, no toggle, no cookie).

## Preview (as admin)

1. Coolify: set `INDIA_PILOT_MODE=admin` on advault-api; redeploy (the migration runs at start).
2. Build web with `NEXT_PUBLIC_INDIA_PILOT_MODE=admin` (e.g. `NEXT_PUBLIC_INDIA_PILOT_MODE=admin npm run cf:deploy`; process env beats `.env.production`). Do NOT commit it to `.env.production` until you want the preview to stay on.
3. Log in as admin, open `/dashboard/admin/india-pilot` ("India pilot" tab): flag state, limits, checklist.
4. "Create India test account" (+91 optional), "Switch into", then `/dashboard/campaigns/new`: Rs budget (floor Rs 150/day, monthly equivalent shown), PIN codes, Hindi/Telugu language (records "pending" only).
5. As admin open `/in/` (landing + pricing), `/in/privacy`, `/in/terms` (drafts), `/in/signup`. Add `?cc=IN` to any page to preview the suggestion banner; the footer shows a United States / India toggle.

## What was built

- `users.region` (`US|IN`, migration 0058, default US) + `campaigns.voice_language/voice_status`. Fixed at signup / admin creation; no code path changes it from IP. `POST /auth/register` accepts `region`; mode off ignores it, mode admin refuses IN (`india_pilot_not_open`) because the public cannot reach `/in/` yet. `GET /auth/me` returns `region`.
- INR budgets: `lib/india/budget.ts`; `POST/PATCH /campaigns` force INR + the India floor/ceiling (Rs 5,000/day) for IN accounts. The generic daily ceiling for USD stays $500 (the zod max moved to the INR ceiling and USD is re-checked in a refinement).
- Geo: `lib/india/geo.ts` (6-digit PIN validation, city fixtures, layered PIN -> city -> radius plan, injected resolver). The real resolver is the existing `resolveZipCriteria(countryCode "IN")`.
- Billing: IN accounts are offered only `customer` billing (`/ad-accounts*`). `assertAdvaultMayCharge` runs before every `providerFor` / `subscriptionProviderFor` call (billing top-up, subscriptions, planBilling restart, new ad, cinematic x2, offer swap x2, website fee); a source-scan test fails if a new file picks a provider without it. The first ad quote is Rs 0 for IN so checkout is skipped.
- Web: `/in/`, `/in/privacy`, `/in/terms`, `/in/signup`, banner (suggestion only, never redirects), `av_region` cookie (US|IN, 1 year, only written for admins), footer toggle, hreflang (`en-US`, `en-IN`, `x-default`), `/region-hint` (Cloudflare `cf-ipcountry`, same value as `request.cf.country`; no middleware because the adapter cannot bundle one, see wrangler.jsonc).
- End card: `phone` prop in the Remotion template, filled with the advertiser's OWN `+91 XXXXX XXXXX` (valid Indian mobile only, IN account, pilot on). Never an AdVault number.
- Voice: `lib/india/voice.ts` language field, voice map (all `voiceId: null`), 8 draft scripts (restaurant, salon, clinic, tutor x Hindi, Telugu) all `needs_native_review`. `planVoiceover` returns "pending, needs spend approval + native review" and the render worker SKIPS the voice step for hi/te campaigns. No audio is generated anywhere.
- Admin: `/dashboard/admin/india-pilot` + `GET /admin/india-pilot`, `POST /admin/india-pilot/test-customers`, `POST .../test-customers/:id/region` (own test customers only, 409 once a campaign exists).

## Google Ads research (no live calls made)

- "Postal Code" is a Google Ads location target type, and Google support material names India among countries with postal-code targeting. Not every PIN is targetable (small or privacy-thresholded ones are not). Source: Google Ads "Location target types by country" and the geo targets CSV (target type column). Plan: look up PIN constants with `GeoTargetConstantService.SuggestGeoTargetConstants` (country IN); fall back to the city; then to a radius around the city centre.
- NOT verified: the exact INR Demand Gen daily minimum. Google's USD floor is $5, which is roughly Rs 400+ at today's rates, so Rs 150 may be refused at launch; `routes/launch.ts` already maps `BUDGET_BELOW_PER_DAY_MINIMUM` back with Google's own figure. Verify with a `validateOnly` call on a real INR test account.
- The Google Ads child account's currency is immutable; an INR account must be created as INR (customer billing means the advertiser links their own payments profile).

## ASSUMPTIONS

1. `users.region` is a new column even though `country_code`/`currency_code` exist; setting IN also sets `country_code=IN`, `currency_code=INR`.
2. Rs 150/day floor and Rs 5,000/day ceiling; monthly equivalent = daily x 30.4.
3. India accounts exist only as admin test customers in admin mode; public IN signup is refused, not downgraded.
4. Allowed callers include admin-owned test customers (needed so an admin can click through as an IN account).
5. Region toggle/banner/hreflang are client-rendered for admins only; a real launch must render hreflang and sitemap entries server-side.
6. The banner country comes from `cf-ipcountry`; `?cc=IN` overrides it (harmless: only admins see anything).
7. End card shows only valid Indian mobile numbers (`+91` then 6-9 and 9 digits); landlines are skipped.
8. Hindi/Telugu: the render worker skips voiceover entirely for those campaigns (an English voice over a Hindi script would be wrong and cost money).
9. The existing post-create campaign page, wallet and top-up UI are still USD-shaped; for IN they are blocked by the API (403 `india_pilot_no_charge`) rather than re-skinned. Making that page India-aware is follow-up work.
10. India draft legal copy is text only, marked "draft, needs legal review". The main `/privacy` page says "one cookie"; it needs a line for `av_region` before the pilot is public.
11. No AdVault Indian address, phone or staff anywhere (tax PE risk); copy says "AdVault by 3PandaLabs".
12. Android/TWA and SiteVault are out of scope. SiteVault (another repo/owner) would need: the same `region` on the shared account (it already shares `users`), `/in/` pages + noindex gate, hreflang, region toggle, INR price display, and the "no charge in the pilot" rule on its own checkout.

## Before a real launch (not done)

Google Ads India setup and INR floor verification; GST explanation text reviewed by an Indian tax adviser; native review of Hindi/Telugu scripts and a spend-approved voice choice; legal review of India privacy/terms (DPDP Act); a public mode with server-rendered hreflang/sitemap; India-aware campaign page and wallet; Razorpay / merchant of record (step 2).
