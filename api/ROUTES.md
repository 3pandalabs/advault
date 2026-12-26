# AdVault API routes

Base: `https://api.advault.3pandalabs.com`. Server-side Worker code uses
`api-internal.advault.3pandalabs.com` instead (see the repo CLAUDE.md).

**Every route below `/auth` requires a bearer access token.** Unlike RsvpVault,
this app has no anonymous product routes at all — nothing an advertiser creates
is meant to be readable without a login.

## Ops

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/health` | none | `{ ok: true }` |
| GET | `/metrics` | `METRICS_TOKEN` bearer | Shared org envelope. 503 when the token is unset. Since 0061 two extra top-level keys: `referrals: [{code, signups, activated, qualified, flagged, actions: {first_ad_launched, first_video_approved, renewed_second_month}}]` (ambassador program, per code, real customers only, aggregates with no personal data; `actions` = distinct non-flagged tagged users who did it, since 0062) and `ambassadorProgram: {pointsPerQualified (20), actions: [ids], actionPoints: {5, 3, 10}}`. |

## Auth

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/register` | 409 `registration_failed` for a taken address — deliberately indistinguishable from any other rejection. Optional `utm: { source?, medium?, campaign? }` (0057): the browser's FIRST-touch utm tags (kept 30 days by the web app), normalised like `/track/landing` and stored in `users.signup_utm_source/medium/campaign` (odd values = null; no backfill). Optional `ref` (ambassador code, A-Z0-9 4-20, normalised) and `deviceId` (random browser id) (0061, `lib/ambassador`): see "Ambassador program" in CLAUDE.md; bad values are ignored, never a 400. Optional `adCampaignId` (0045): the campaign whose ad brought them (the web app keeps `utm_campaign` 30 days); a known campaign id is stored in `users.signup_campaign_id`, anything else is ignored. |
| POST | `/track/visit` | Public, no session (2026-11-21, migration 0045, `routes/siteVisits.ts`). `{ campaignId, path? }`, sent once per browser session when a page on advault.3pandalabs.com loads with `utm_campaign=<campaign id>`. Adds 1 to `campaign_site_visits` (campaign, UTC day, pathname only); no IP, user agent or visitor id stored. Always **204** (unknown/malformed id, over the cap, rate-limited: nothing counted, same answer). Limits: 30 per IP per hour (in memory only), 2,000 per campaign per day. |
| POST | `/track/landing` | Public, no session (2026-12-15, migration 0057, `routes/funnel.ts`). `{ source?, medium?, campaign? }` = the landing URL's utm tags, sent once per browser session. Tags are lower-cased and kept only if plain (<= 64 chars, `[a-z0-9_.:-+ ]`); a landing with neither source nor campaign is ignored. Adds 1 to `utm_site_visits` (UTC day, source, medium, campaign); no IP, user agent or visitor id stored. Always **204**. Limits: 30 per IP per hour (memory only), 5,000 per row per day, 500 distinct rows per day. |
| POST | `/events` | Public, no session needed (2026-12-26, migration 0063, `routes/funnelEvents.ts`, `lib/funnelEvents`). First-party funnel events: `{ anonId: uuid, events: [{ event, step?, props? }] }`, 1-10 events, body <= 2 KB (else **413**). Accepts `application/json` or `text/plain` (sendBeacon). Strict allow-list: event names `landing_view, lookup_started, lookup_result{found}, lookup_continue, signup_view, signup_submitted, signup_error{code}, onboarding_view, onboarding_choice{path: platform|own_google}, wizard_step_view/_next (step 1-4), wizard_validation_blocked (step, {field}), wizard_upload_started/_failed, wizard_launch_clicked, wizard_launch_failed{code}, wizard_launch_succeeded, client_error{where, code}`; prop values are booleans, numbers or short `[A-Za-z0-9_.:-]` tokens; anything else (unknown event, unknown key, spaces/free text, extra fields) = **400**. `Sec-GPC: 1` or `DNT: 1` = **204**, nothing stored; admin sessions and test-customer sessions are also dropped. Rows go into `funnel_events` with `user_id` only when a valid access token is sent, plus coarse `device` (mobile/desktop) and `browser` family; **no IP, no user agent, no email/name/phone/business name/place id**. Limit 120 requests per IP per hour (memory only, **429**). Otherwise **204**. Rows older than 90 days are deleted by a daily sweep in the API (`startFunnelEventsPurge`). |
| POST | `/auth/login` | Password length isn't checked here (only on register), because accounts made on SiteVault may have 8–9 characters. |
| POST | `/auth/refresh` | Rotates: the presented token is destroyed. |
| POST | `/auth/logout` | Always 204. |
| POST | `/auth/handoff` | One-tap sign-in FROM SiteVault (2026-11-20, `routes/signinHandoff.ts`, `lib/signinHandoff`). `{ token }` (from the web page `/auth/handoff?t=&to=`, minted by SiteVault `GET /go/advault`) → the same `{ accessToken, refreshToken }` as `/auth/login`. Token = `<b64url payload>.<b64url HMAC-SHA256(SITEVAULT_INTERNAL_TOKEN, "3pl-signin-v1." + payload)>`, payload `{ v:1, purpose:"signin-advault", uid, email, iat, exp, nonce }`. Checked: constant-time MAC under that prefix (editor `sv-embed-v1.` / create `sv-embed-create-v1.` tokens can never pass), purpose, life <= 60 s (5 s skew), single use (nonce into `signin_handoff_nonces`, migration 0044, before any account check), user exists and not deleted, email still equals the token's, not `role = admin` (admins sign in by hand), not a test customer. Every refusal: **401** `handoff_refused` (the reason is logged, never the token); the page then goes to `/login?next=<to>`. Exception (2026-11-22): a fully valid token for an admin answers **401** `handoff_admin`, and the page goes to `/login?next=<to>&handoff=admin`, which says admins sign in there directly. `cache-control: no-store`. |
| POST | `/auth/sitevault-handoff` | Signed in. One-tap sign-in TO SiteVault. `{ to? }` (a SiteVault path; anything not a relative `/...` path becomes `/account`) → `{ url }` = SiteVault `/auth/handoff?t=<60 s single-use "signin-sitevault" token>&to=<to>`, or `{ url: null }` when `SITEVAULT_INTERNAL_TOKEN` is unset or the REAL role is admin (the web then opens the plain SiteVault link). A test customer's `*.invalid` email is sent as "" (SiteVault finds the id-only account by id). SiteVault checks MAC, purpose, life, single use (KV), the account linked to that uid only (never by email), email, not admin. `cache-control: no-store`. |
| GET | `/auth/me` | Also `signupApp` (`advault` / `sitevault`) and `usesSitevault` (the account has a SiteVault website); the empty dashboard links to SiteVault when either says so. `testAsCustomer`: admin "Test as customer" is on (`role` stays the real role). |
| PATCH | `/auth/me/test-mode` | `{ on: boolean }` → `{ testAsCustomer }`. Admins only (real role from the DB): **403** `admin_role_required` otherwise, 401 without a session. While on, the admin is billed like a standard advertiser (plan gate at launch, $10 ad, website fee, offer combo, redo metering, own-video closed, video bundle paid, one website per account) and every Stripe charge is 50 cents (`TEST_PRICE_MINOR`), tagged `metadata.test_mode=1`; subscriptions use an inline monthly `price_data`. Ad budget top-ups are unchanged. Admin routes keep the real role. `GET /plans` with a session reports `testMode` and the test fee. See `lib/testMode`. |
| PATCH | `/auth/me` | Profile fields only (`displayName`, `businessName`, `businessCategory`, `phone`; `null` clears) — never email or role, which are stripped. **400** `nothing_to_update` when no profile field is left (`{}`, or only email/role); it was a 500. |
| DELETE | `/auth/sessions` | Signs out everywhere. |
| GET | `/auth/me/deletion` | Preview for the confirmation screen: `{ liveCampaigns, activePlan, walletBalanceMinor, currencyCode }`. |
| POST | `/auth/me/delete` | `{ password }`. **204**; 403 `wrong_password`; 401 `account_deleted`. See below. |

### Admin test customers (0030, `routes/testCustomers.ts`)

Separate customer accounts a real admin owns (`users.test_owner_id`) and switches into, so one-per-account things (website, ad account, Mercury card, plan) can be tested from scratch. Real admin = `users.role` from the DB (never the JWT). From inside a test customer, these act for its owner.

| Method | Path | Notes |
|---|---|---|
| GET | `/test-customers` | `{ customers: [{ id, name, createdAt }], current }` (`current` = the test customer this session is in, else null). **403** `admin_role_required` for anyone else. |
| POST | `/test-customers` | `{ name }` → **201** `{ id, name, createdAt }`. Role advertiser, email `test-<hex>@test.advault.invalid`, random unknown password (cannot log in; `/auth/login` also refuses). 409 `too_many_test_customers` past 50. |
| POST | `/test-customers/:id/switch` | `{ refreshToken? }` → `{ accessToken, refreshToken }` for the test customer (access token carries `testOwner: <adminId>`). The presented refresh token's session is ended. **404** `test_customer_not_found` unless it is the caller's (owner's) own. |
| POST | `/test-customers/back` | `{ refreshToken? }` → the admin's token pair. Only from a session whose `testOwner` claim matches the row's `test_owner_id` and whose owner is still an admin; **403** `not_in_test_customer` otherwise. |

A test customer is always test mode (`lib/testMode`: $0.50 charges tagged `test_mode=1`), its launch is forced to `validateOnly` (response adds `testCustomer: true`), its Google account / Mercury card / ops alerts are named `TEST · <name>`, Stripe gets no `customer_email`, and it is left out of revenue (`/metrics`, `/admin/ad-production`, `/admin/business`). `/auth/me` returns `isTestCustomer`. `/auth/refresh` keeps the claim, and refuses once the owner is no longer an admin.

### Account deletion

Google Play requires it in-app (`lib/accountDeletion.ts`). Nothing blocks it.
In order: live campaigns are paused at Google (MCC token, best effort; still
flipped to `paused` locally if Google refuses), then in one transaction the plan
is cancelled immediately, sessions, YouTube channel rows and brought-your-own
Google Ads rows (encrypted refresh tokens) are deleted, uploaded photos/logos
are deleted (R2 objects after commit), and the user row is **anonymised, not
deleted**: payments, purchases, invoices, campaigns and the wallet ledger
cascade from it and are the financial records we keep. Email →
`deleted+<id>@advault.invalid`, password → an unusable hash, name →
"Deleted user", business name/category/phone → null, `deleted_at` → now.
Managed Google Ads rows stay (MCC children with our Mercury card). Ops get one
ntfy alert listing the manual clean-up: freeze the Mercury card, refund any
wallet balance, pause anything Google refused, remove videos from AdVault's
YouTube channel. Already-issued access tokens get 401 `account_deleted`
(`auth/deleted.ts`) and expire within 15 minutes regardless; the address can
sign up again as a new account.

Compliance records (migration 0043): `ad_attestations` and `terms_acceptances`
rows are KEPT (the record of what the client confirmed), but their
`ip_address` and `user_agent` are blanked in the same transaction, the one
UPDATE the append-only trigger allows.

Password reset (2026-11-18, `lib/passwordReset`): `POST /auth/password-reset/request`
`{ email }` always answers **204**, whether or not the email has an account, and
emails a single-use link (30 minutes) to the web page `/reset-password`.
`POST /auth/password-reset/confirm` `{ token, password (10–200) }` answers **204**,
or **400** `invalid_or_expired_token`. SiteVault uses its own
`/internal/sitevault/password-reset/*`. Without `MAILER_TOKEN` no mail is sent.

## Internal: SiteVault (shared 3PandaLabs account)

Server to server from the SiteVault Worker, bearer `SITEVAULT_INTERNAL_TOKEN`
(= the Worker's `INTERNAL_TOKEN`), over the DNS-only `api-internal` host.
401 without it. `users` is the one account store for AdVault and SiteVault
(`routes/sitevaultAuth.ts`, `lib/sharedAccount`, migration 0025).

| Method | Path | Notes |
|---|---|---|
| POST | `/internal/sitevault/verify-login` | `{ email, password }` → `{ ok, userId, email }`; 401 `invalid_credentials` (same timing for unknown emails). |
| POST | `/internal/sitevault/accounts` | `{ email, password (8–200), createdAt?, sitevaultUsedAt? }` (ISO). **201** `{ ok, userId, email }`, a new user with `signup_app = 'sitevault'` (bcrypt, like every account). **409** `email_exists` with the existing `userId`: nothing on that account changes, never its password. SiteVault links that id only after the person proved the SiteVault password for the same email (lazy move); a fresh sign-up is told to sign in. `createdAt` keeps an older SiteVault account's date; `sitevaultUsedAt` stamps its first website. Future times are clamped to now. |
| POST | `/internal/sitevault/usage` | `{ userId, at? }` → `{ ok }`: stamps `sitevault_first_used_at` (only fills NULL or moves earlier). 404 `not_found` for an unknown or deleted account. |

## Leads inbox (2026-11-27, migration 0050, `lib/leads`)

"Request a quote", "Call me back" and booking requests from a customer's
SiteVault site. Internal routes: `routes/sitevaultLeads.ts`, bearer
`SITEVAULT_INTERNAL_TOKEN`, 401 before validation. Owner identity on the
read/update routes is `advaultUserId` and/or `email` (one is required, 400
otherwise); a lead id not owned by it is 404. Status values: `new` (quotes,
call-backs start here), `requested` (bookings start here), `contacted`,
`confirmed`, `declined`, `done`.

| Method | Path | Notes |
|---|---|---|
| POST | `/internal/sitevault/leads` | `{ slug, kind: quote / callback / booking, name, phone, email?, message?, bestTime?, photoUrls?: https[] (max 10), booking?: { service, durationMin (5-720), start (ISO with offset), timezone (IANA) }, source?: { referrerHost?, utmSource?, utmCampaign? }, ownerEmail?, advaultUserId?, idempotencyKey (e.g. "<slug>:<random>") }` (blank strings = absent). **201** `{ leadId }`; **200** with the same `leadId` on a replay of `(slug, idempotencyKey)` (no second email). **409** `{ error: "slot_taken" }` when a booking overlaps (half-open) a booking of that slug in `requested` / `new` / `contacted` / `confirmed`, checked under a per-slug advisory lock in the insert's transaction. **400** on validation (`booking` required for kind booking). Owner = `advaultUserId`, else `ownerEmail`, else the site link we keep (`purchases.website_slug` / `site_offer_slug`, `campaigns.landing_url` / `sitevault_pending_url` on `<slug>.3pandasite.com`); none = stored with `user_id` NULL + ntfy ops alert. Campaign attribution: `source.utmCampaign` = a campaign id of that owner (every launch tags `utm_campaign=<id>`, lib/googleAds/utm). Emails the owner (account email, else `ownerEmail`; never `*.invalid`; max 20/hour per site) from sitevault@3pandalabs.com "SiteVault", Reply-To = the customer; bookings carry signed Confirm / Decline links (`/leads/action?t=`). |
| GET | `/internal/sitevault/leads/busy` | `?slug&from&to` (ISO, `from < to`, max 120 days) → `{ busy: [{ start, end }] }` (bookings holding a slot). |
| GET | `/internal/sitevault/leads` | `?slug?&advaultUserId?&email?&kind?&status?` → `{ leads: [{ id, kind, status, siteSlug, name, phone, email, message, bestTime, photoUrls, booking: { service, durationMin, start, end, timezone } or null, source, campaignId, reviewRequestedAt, createdAt }] }` (newest first, max 500). |
| POST | `/internal/sitevault/leads/:id/status` | `{ status, advaultUserId?, email? }` → **204**. A booking moved to confirmed / declined emails the customer (real email only), once per status. |
| POST | `/internal/sitevault/leads/:id/review-request` | `{ reviewUrl (https), advaultUserId?, email? }` → **204**; **400** `no_customer_email`; **409** `review_already_requested` (once per lead, ever); **503** `mailer_unavailable` (claim released). |

Owner (session, `routes/leads.ts`): `GET /leads?kind&status` → `{ leads, newCount }`;
`GET /leads/count` → `{ new }` (nav badge: `new` + `requested`); `POST /leads/:id/status {status}`
→ `{ lead }`; `GET /leads/review-links` → `{ links: { <slug>: url or null } }` (SiteVault
`GET /api/internal/sites/<slug>/review-link` `{ reviewUrl }` or `{ url }`; 404 = no link);
`POST /leads/:id/review-request` (link from SiteVault: 409 `no_review_link`, 502
`sitevault_unavailable`, then as above). Public, token in the body: `POST /leads/link {token}`
→ `{ action, status, name, service, when }` (preview only) and `POST /leads/link/apply {token}`
→ `{ status }` (the web page's button). Token = HMAC-SHA256 keyed with `JWT_SECRET`, prefix
`3pl-lead-v1.`, lead id + action + expiry (14 days); repeat taps are no-ops; a `done` booking is
never changed by a link. `GET /campaigns/:id/results` carries `websiteLeads { quote, callback,
booking, total }` for the range. `/metrics` `counts.leads*` (real customers only;
`leadsUnmatched`). Account deletion deletes the user's leads (and unmatched leads under its email).

## Find my business on Google (2026-11-27, migration 0051, `lib/places`)

Session routes (`routes/places.ts`), 30 calls/hour per user, hidden when
`GOOGLE_PLACES_API_KEY` is unset (503 `places_not_configured`):
`GET /places/enabled` → `{ enabled }`; `POST /places/search { query }` →
`{ results: [{ placeId, name, address }] }` (Text Search, mask
`places.id,places.displayName,places.formattedAddress`, 5 results);
`GET /places/:placeId` → `{ placeId, name, address, zip, city, phone, website, primaryType,
hours, rating, ratingCount, mapsUrl, ratingEligible }` (Place Details, mask
`id,displayName,formattedAddress,nationalPhoneNumber,websiteUri,regularOpeningHours,primaryType,rating,userRatingCount,googleMapsUri`; `no-store`).
Only `campaigns.google_place_id` is stored (`POST/PATCH /campaigns` `googlePlaceId`,
`showGoogleRating`; `POST /campaigns/:id/website` `placeId`). SiteVault gets `placeId` in the
site create and the builder draft; the builder draft also re-fetches phone / town / hours for
it. The renderer adds "★ 4.8 on Google (120 reviews)" to the template end card only when
`show_google_rating` and a FRESH lookup says 4.0+ with 5+ reviews.

## Referral program (2026-11-28, migration 0052, `lib/referrals`, `routes/referrals.ts`)

One program for AdVault + SiteVault (shared accounts). Rate, months, hold,
minimum and W-9 line: ONE config, `lib/referrals/config.ts`.

- `GET /referrals/program` PUBLIC → `{ ratePercent, months, holdDays, minPayoutMinor, cookieDays, currency }`.
- `POST /referrals/click {code, app: advault|sitevault}` PUBLIC beacon, always 204; daily
  totals in `referral_clicks`, no IP stored (in-memory rate limit, 60/h/IP).
- `GET /referrals/me` (session) → code, `links.{advault,sitevault}`, clicks, signups,
  payingCustomers, `pendingMinor` / `payableMinor` / `paidMinor`, payoutEmail, program.
  Makes the partner row on first call.
- `PUT /referrals/me/payout-email {payoutEmail}` (session): PayPal/Wise email, "" clears;
  400 `invalid_payout_email`.
- Attribution: `POST /auth/register` and `POST /internal/sitevault/accounts` take optional
  `referralCode` (the `3pl_ref` cookie). Set once on `users.referred_by_user_id` /
  `referred_at` (trigger refuses any later change). Ignored: unknown code, same user,
  same non-free-mail domain, an older SiteVault account being moved over.
- Commissions: the purchases, plan-invoice and creation-fee Stripe handlers record
  `rate x OUR revenue` (plan invoice: fee only, never `budget_minor`; top-ups: never) for
  the customer's first `months` from their first commissioned payment. Unique per Stripe
  event id and per (source_kind, source_id). Skipped: not referred, non-USD, test mode,
  admins / internal / marked test / test customers, deleted partner.
  `pending` → `payable` after `holdDays` → `paid` (admin). `charge.refunded` /
  `charge.dispute.*` on `/webhooks/stripe` (signature-checked) cut or reverse a
  commission still inside its hold (refund: ad budget first, then revenue).
- `POST /internal/sitevault/referral-payments` (bearer `SITEVAULT_INTERNAL_TOKEN`)
  `{userId, stripeEventId, sourceId, amountMinor, currency, stripeRefs[], paidAt?, testMode?}`:
  SiteVault's paid Stripe events; revenue = the amount.
- Admin (admin session or `ADMIN_ANALYTICS_TOKEN`): `GET /admin/referrals/payouts?month=YYYY-MM`
  → per partner `{partnerUserId, partnerEmail, code, payoutEmail, commissions, totalMinor,
  meetsMinimum, paidThisYearMinor, needsW9}` for commissions payable before the month's end;
  `GET /admin/referrals/payouts.csv?month=`; `POST /admin/referrals/mark-paid
  {partnerUserId, month, payoutRef?}` (idempotent); `POST /admin/referrals/commissions/:id/reverse
  {reason}` (409 `not_reversible` once paid); `GET /admin/referrals/code-exists?code=` (same guard;
  code A-Z0-9 4-20, any case, else 400 `invalid_code`) → `{exists}` boolean only, true if it is a partner
  code or an ambassador code already tagged on a user (migration 0061).
- Account deletion clears the partner's payout email; commission rows stay.

## Assets

| Method | Path | Notes |
|---|---|---|
| POST | `/assets/presign-upload` | Key is generated server-side from the caller's user id, never accepted from the client. |
| POST | `/assets` | Confirms an upload. Rejects a key not minted for this user. |
| GET | `/assets` | |
| POST | `/assets/presign-download` | Authorized by the key's `users/<id>/` prefix. |
| DELETE | `/assets/:assetId` | Deletes the row, then best-effort deletes the object. |

## Campaigns

| Method | Path | Notes |
|---|---|---|
| POST | `/campaigns` | Creates a draft. Nothing chargeable. Optional `audienceFilters` `{ages?, genders?, parentalStatuses?, incomes?, languages?}` (null/absent = everyone; values in `lib/audience/policy.ts`) and, for real estate, `targetAddress` `{street, city, state, postalCode}` with `targetZipCodes: []`. **400** `housing_demographics_not_allowed` / `housing_zip_targeting_not_allowed` / `listing_address_required` / `zip_codes_required` with a `detail` sentence (US housing-ads policy: no age, gender, parental status or ZIP targeting; income and language allowed).  Real estate also takes `realty` `{adType: 'listing'|'agent'|'sold', price?, beds?, baths? (.5 steps), openHouse?: {date, start, end}}` (lib/realty): a listing ad names the street, price, beds/baths and open house; an agent ad promotes the agent and city. Optional `adSchedule` `{days, startHour, endHour} | null` (0037; null = every day, all day; sent at launch as AdSchedule criteria). Optional `runDays` `7 | 14 | null` (absent/null = always on; migration 0033): launch turns 7/14 into `endsOn` and Google's `Campaign.end_date_time`. **400** `claim_not_allowed` `{detail, phrase}` when `offerDetails` has a claim Google clearly forbids (`lib/categories/claims.ts`; PATCH checks it too when `offerDetails` or `businessCategory` changes). Optional **first-ad inputs** (2026-11-20, the wizard sends them so the FIRST ad uses them): `badges` (body of PUT `/badges`), `categoryExtras` (body of PUT `/extras`), `beforeAfter` `{pairs, attested}` (body of PUT `/before-after`), checked by the same functions as those routes (`checkBadges`, `checkCategoryExtras`, `checkBeforeAfter`) and answering the same 400s (`badge_*`, extras codes, `before_after_*`, `unknown_assets`); any problem refuses the whole create (nothing inserted). Stored with `*_attested_at/by` on the new row, so `POST /creatives` / the paid new-ad order read them when they generate. Not accepted by PATCH. |
| GET | `/campaigns` | |
| GET | `/campaigns/:campaignId` | Includes creatives — what the dashboard polls. |
| PATCH | `/campaigns/:campaignId` | 409 `campaign_is_live`. 409 `campaign_already_launched` for category / area / listing once a Google campaign exists; 409 `category_locked` for a new category once an ad was made or paid for. A new category clears badges, extras and before & after; crossing in or out of housing also clears the area, listing and audience. Same targeting fields and 400s as POST, checked against the row as it would be after the patch. `runDays` (7/14/null) is changeable until the campaign exists at Google, then **409** `campaign_already_launched`; so are `audienceFilters` and `adSchedule` (use the targeting route below). |
| PUT | `/campaigns/:campaignId/targeting` | Owner only. **409** `ad_taken_down` when AdVault took the ad down (nothing saved, no Google call). `{audienceFilters?: {...} \| null, adSchedule?: {days: ["mon"..."sun"], startHour 0-23, endHour 1-24 (> start), extraWindows?: [{days, startHour, endHour}] (max 2, no overlap with another window on the same day)} \| null}` (strict, at least one; a field left out is left alone; schedule null or every day 0-24 = always) → `{campaign, appliedAtGoogle, changedAtGoogle?}`. The schedule is one AdSchedule campaign criterion per day (account time zone; unchanged days kept, others removed/created, `lib/schedule/policy.ts`, column `ad_schedule`, 0037). Before launch: saved on the row (launch sends it). Once a Google campaign exists (live or paused): applied at Google FIRST in one atomic mutate (`lib/googleAds/targeting.ts`: reads the ad group's Audience + language criteria, then updates the Audience's dimensions / creates and attaches one / removes the criterion for everyone, and diffs languages at the ad-group or campaign level), then saved with `google_audience_resource_name` (0036). No mutate when nothing changes. **400** `housing_demographics_not_allowed` (real estate: no age/gender/parental); **409** `ad_account_unavailable` / `ad_account_revoked`; **502** `google_ads_error` with `detail` (row unchanged, the old audience keeps serving). |
| DELETE | `/campaigns/:campaignId` | 409 `campaign_already_launched`, `campaign_rendering`, `campaign_has_payment`; 409 `campaign_is_live` — deleting the row would not stop the spend. |
| GET | `/campaigns/:campaignId/before-after` | Owner only. `{allowed, pairs: [{beforeAssetId, afterAssetId, beforeKey, afterKey}], attestedAt}` (lib/beforeAfter). `allowed` = the category may show before & after (trades only). A deleted photo drops its pair. |
| PUT | `/campaigns/:campaignId/before-after` | Owner only, any status (never re-renders). Body `{pairs: [{beforeAssetId, afterAssetId}] (max 2), attested}`; `[]` removes them. **400** `before_after_not_for_category` / `before_after_attestation_required` / `before_after_same_photo` / `before_after_duplicate_photo` (with `detail`), `unknown_assets` (not the user's own photo). Stores `before_after`, `before_after_attested_at/by`. Used by the next ad made and by "Make me a website". |
| PUT | `/campaigns/:campaignId/offer` | Owner only, ANY status (2026-11-20). Body `{offerDetails (1-2000, trimmed), callToAction? (1-40)}` (strict) → `{campaign, liveAdUnchanged, warnings: [{id, level, phrase, reason}]}`. **400** `claim_not_allowed` `{detail, phrase}` when the text has a claim Google clearly forbids (today: a housing exclusion like "adults only" in a real-estate ad; `lib/categories/claims.ts`). Other risky claims save and come back as `warnings`. Saves the offer the next ad is written from. Never calls Google and never re-renders: a live ad keeps the text and video it launched with (`liveAdUnchanged: true`). Used by the season card (`lib/categories/seasons.ts`). |
| GET | `/campaigns/:campaignId/badges` | Owner only. `{options: BadgeId[], selection: {ids, licenseNumber?}, chips: string[], attestedAt}` (lib/categories/badges, 0039). `options` = the category's badges (e.g. auto: `ase_certified`; landscaping: `pesticide_license`; typed-in categories: the generic three). |
| PUT | `/campaigns/:campaignId/badges` | Owner only, any status (never re-renders, never touches Google). Body `{ids: BadgeId[], licenseNumber?, attested}` (strict); `[]` removes them. **400** `badge_not_for_category` / `badge_attestation_required` / `badge_license_number_required` / `badge_license_number_invalid` / `badge_too_many` (max 4) / `badge_duplicate` (with `detail`). Stores `badges`, `badges_attested_at/by`. The next ad made shows the chips on its end card and the script writer may use them. |
| GET | `/campaigns/:campaignId/extras` | Owner only. `{available: ("spotlight"\|"orderUrl"\|"makes"\|"neighborZips")[], extras}` (lib/categories/extras, 0040): restaurant = featured dish + order link, auto repair = makes, landscaping = existing-customer ZIPs; `[]` for others. |
| PUT | `/campaigns/:campaignId/extras` | Owner only, any status (never re-renders, never touches Google). Body `{spotlight?: {dish, price?, assetId?}, orderUrl?, makes?, neighborZips?}` (strict; trimmed, deduped, empty = none; replaces the whole object). **400** `extras_not_for_category` / `spotlight_dish_required` / `spotlight_too_long` / `order_url_invalid` / `makes_invalid` (max 12) / `neighbor_zips_invalid` (with `detail`), `unknown_assets` (dish photo not the user's own). The next ad made leads with the dish photo (max 5 photos), puts "Try our <dish> · <price>" or "We service Toyota · Honda" on the end card (`script.endCardLine`) and tells the writer. Pointing the ad at the order link or the ZIPs is a separate PATCH `/campaigns/:id` (`landingUrl` / `targetZipCodes`, before launch only). |
| GET | `/campaigns/stats` | Signed in; the caller's OWN campaigns only. The dashboard list's stats row (2026-11-20): every launched campaign (Google campaign exists) as `{campaignId, currency, walletPays, totals, lastSyncedAt}`, plus `note`. `totals` = the metrics summary since launch (all stored days), **null until Google's first numbers** (UI: "Waiting for Google's first numbers"). `walletPays` = the ad account is platform-billed (the campaign page has the "Your ad budget" top-up card). One query (`ownerCampaignStats` in `lib/adMetrics`), reads `campaign_daily_metrics`, never Google. Not-launched campaigns are left out. |
| GET | `/campaigns/:campaignId/metrics?days=7` | Owner only. `{launched, days, since, currency, note, totals, daily[], lastSyncedAt}`. `days` 1–90 (default 7). Each summary: `impressions, views, clicks, spendMinor, spendDisplay, costPerViewMinor, costPerViewDisplay, ctr, viewRate` (rates 0..1, null with no denominator). Reads `campaign_daily_metrics`, never Google; `totals` is null before launch. |
| GET | `/campaigns/:campaignId/results?range=7d\|30d\|all` | Owner only (404 otherwise). "How your ad is doing" (2026-11-19). Before launch `{campaignId, launched: false, range}`. After: `{launched: true, range, since, currency, note, totals, balance, trend[], breakdowns, lastSyncedAt}`. `totals` = the metrics summary plus `costMicros`, `costPerClickMinor/Display` (null with no clicks); null when nothing is reported. `balance` (platform billing only, else null) = wallet `{balanceMinor, display, daysLeft}`, days left at the last 7 days' average daily spend (daily budget before any spend). `trend` = per day `{date, views, clicks, spendMinor, costPerViewMinor}`. `breakdowns.{age, gender, device, network, location, hour, dayOfWeek}` = `[{segment, label, share, impressions, views, clicks, spendMinor, ...}]` or **null when Google reported nothing** (UI: "Not enough views yet"). `location` = top 5 ZIPs, else cities. `all` starts at `launched_at`. `suggestions` (2026-11-20, `lib/adMetrics/suggestions.ts`) = up to 2 `{id, dimension: age\|gender\|dayOfWeek\|hour, metric: click\|view, label, message, question, action, apply, reachWarning}`; `apply` is the body for `PUT /campaigns/:id/targeting` (age/gender narrow `audienceFilters`, keeping the rest and Google's unknown group; weekdays/weekends or a morning/afternoon/evening block set `adSchedule`). Usually `[]`. Reads `campaign_daily_metrics` + `campaign_segment_metrics` (0035), never Google. |

## Change my offer (2026-11-21, migration 0047, `lib/offerSwap`, `routes/offerChanges.ts`)

A cheap RE-CUT of a launched campaign's ad (or, when the ad is the owner's own uploaded video, that video + one "This month's offer" end slide) with a new offer (cached photo motion clips, opener, pro photos and narrator reused; new sticker, captions, end card text and one voiceover), published as NEW creatives and added as a NEW ad to the SAME ad group. The old ad is paused (base / launch ad) or removed (an older offer's ad) only after Google approves the new one; on the end date the campaign returns to its base ad and keeps running. None of these routes calls Google: the renderer's swap sweep (`lib/offerSwap/sweep.ts`, every 10 min) does. Owner only (404 otherwise).

| Method | Path | Notes |
|---|---|---|
| GET | `/campaigns/:campaignId/offer-changes` | `{eligible, refusal, mode: recut|slide|null, quote: {charge: included\|paid\|exempt, amountMinor, display, includedLeft, planIncludesChanges, available}, current, live, lastEnded, lastProblem, hasBase, whatsappEnabled}`. `current` / `live` = `{id, offerText, endsAt, endsAtInferred, status, stage: making\|preview\|waiting_payment\|waiting_google\|live\|back_to_base\|disapproved\|failed, charge, reviewPhrases, createdAt, confirmedAt, mode: recut\|slide, progress: {startedAt, expectedSeconds}\|null, creatives: [{aspectRatio, renderStatus, videoUrl, thumbnailUrl}]}` (presigned 10-minute preview URLs). `progress` drives the card's bar: `rendering` from `createdAt` (75 s slide, voice-over included / 240 s re-cut), `publishing` from `confirmedAt` (120 s), null otherwise (no bar for Google's review; `offerChangeProgress`). |
| POST | `/campaigns/:campaignId/offer-changes` | Make a preview. Body (strict) `{offerText (3-500), endsOn? 'YYYY-MM-DD', callToAction?, photoAssetId? (one owned photo: leads the ad; motion clip only with `OFFER_CHANGE_PHOTO_MOTION=on`), attestation}`. Gates: taken down, terms (409 `terms_not_accepted`), the two ticks (400 `attestation_required`; recorded as `generate`). **400** `claim_not_allowed` `{detail, phrase}` (housing exclusion etc., same rules as every offer), `ends_on_in_past` / `ends_on_too_far` (> 92 days) / `ends_on_invalid`, `unknown_assets`. `photo_not_for_upload_ads` (a `photoAssetId` sent for an uploaded-video ad, `mode: slide`). **409** `campaign_not_launched`, `no_recut_source` (no generated or uploaded launched video, e.g. a cinematic film), `offer_change_in_progress` (one is paid for / at Google). **429** `offer_change_daily_limit` (6 previews / campaign / 24 h). A newer preview supersedes an older preview (its cuts deleted). No end date = `inferOfferExpiry` (end of month when none stated, `endsAtInferred`). The first change also queues the campaign's no-offer BASE cut when the launch ad had an offer. **Uploaded-video ad (`mode: slide`, 2026-11-22):** one approved `kind = upload` cut per launched shape = the same video + a "This month's offer" end slide (offer, "Until <date>"), READ OUT (2026-11-22: `render_info.slide.narration`, e.g. "This month's offer: $25 off. Until December 31st."; the slide is max(4 s, voice + 0.6 s), max 10 s), made in the renderer (`render_info.engine = offer_slide`, `render/offerSlide.ts`) with ffmpeg + ONE TTS call per change (the ads' voice path, cached in R2 so both shapes share it; voice failure = the silent 4 s slide, `render_info.slide.voice: null` + `voiceError`); its base is the launch ad itself (recorded as `campaigns.base_ad_resource_name`, no base cut); the rest of the flow (preview, confirm, price, swap, end date) is unchanged. REVIEW phrases set `compliance_status = needs_review` (admin queue). 201 `{change, quote}`. Never charges. |
| POST | `/offer-changes/:changeId/confirm` | "Put it live" (status `preview` only, else 409 `offer_change_not_ready`). 409 `needs_review` while wording waits for an admin, `ends_on_in_past`. Included (plan's 1 a month, claimed atomically by `uq_offer_changes_included_month`) or exempt (admin / at_cost) → `{status: "publishing", charge}`: YouTube uploads of the NEW creatives start. Otherwise a $2 Stripe checkout (`sku = offer_change`, `us-offer_change`; 50 cents in test mode; returns to the campaign page `?offerChange=paid#change-offer`) → `{status: "awaiting_payment", charge: "paid", checkoutUrl, purchaseId, display}`; the shared `/webhooks/purchases/stripe` marks it paid and starts publishing (`onOfferChangePaid`, idempotent). 409 `offer_change_not_available` (no price in this currency). |
| POST | `/offer-changes/:changeId/checkout` | Re-opens an abandoned $2 checkout (same purchase). 409 `no_open_payment`. |
| POST | `/offer-changes/:changeId/cancel` | "Not now": a change still `rendering` / `preview` / `awaiting_payment` (its unpublished cuts deleted, the pending purchase cancelled). 409 `offer_change_not_cancellable` once it is at Google. |
| GET | `/offer-changes` | The owner's in-flight and live changes `{changes: [{id, campaignId, status, offerText, endsAt}]}` (dashboard card chips). |
| POST | `/offers/current` | (existing) For a Keep it running subscriber now **409 `plan_uses_offer_changes`** `{campaignId}` (was `plan_has_no_offers`): the page sends them to "Change my offer". Offer / managed lines unchanged. |

**WhatsApp** (`POST /webhooks/whatsapp`, X-Hub-Signature-256 over the raw body with `WHATSAPP_APP_SECRET`; `GET` = Meta's `hub.challenge` handshake with `WHATSAPP_VERIFY_TOKEN`). With `OFFER_SWAP_WHATSAPP=on` (and Meta configured) a Keep it running subscriber's text, photo (+ caption), voice note (fal Whisper, capped: 2 MB, 90 s, 6 a day; else "please type it") or YES / Not now button goes to `handleSwapInbound` (`lib/offerSwap/whatsapp.ts`): an offer makes a preview (`source: whatsapp`), the sweep sends the 9:16 cut as a video message plus a YES / Not now button message (inside the 24-hour window only) carrying the two attestation sentences; YES records the attestation (`user_agent: whatsapp`) and confirms (included → "Sent to Google"; paid → a Stripe link). Everyone else, and everything with the flag off, uses the original loop (text only). Always 200 once the signature holds.

**WhatsApp number + opt-in (2026-11-21, migration 0048).** `POST /auth/register` and `PATCH /auth/me` take an optional `phone` (any format WITH a country code, stored E.164 by `lib/phone`; 400 `invalid_phone`) and `whatsappOptIn` (true stamps `users.whatsapp_opt_in_at`, needs a phone, else 400 `whatsapp_opt_in_needs_phone`; false clears it; `phone: null` removes both). `GET /auth/me` / the PATCH return `whatsapp {phone, optedIn, available, enabled, publicNumber?, waLink?}`; the number (`WHATSAPP_PUBLIC_NUMBER`, default "+1 (332) 316-8453") only when `enabled`. `OFFER_SWAP_WHATSAPP` = `off` | `internal` | `on`: every send (offer-change loop AND monthly offer cycles) needs `WHATSAPP_SENDS=on` + the opt-in, and with `internal` an `is_internal` account. Senders are matched EXACTLY on E.164 (`matchPhone`); no match / several matches = one free-text reply per number per 24 h ("add it in Settings" / "use your campaign page") while the loop is on, nothing when off.

## Admin analytics

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/admin/metrics?days=7` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | Every launched campaign (live + paused) with business name, owner email, status, currency, Google customer id and the same totals summary; plus `totals` keyed by currency (never summed across currencies). Since 0045 every campaign's `totals` and each currency total also carry `siteVisits` (ad-click visits to advault.3pandalabs.com in the range, `campaign_site_visits`) and `signups` (accounts created in the range with that `signup_campaign_id`). The token is for a server-side caller such as the org admin site's Worker; unset = admin sessions only. Deliberately NOT `METRICS_TOKEN` — this names businesses and their spend. |
| GET | `/admin/ad-production?since=YYYY-MM-DD&until=YYYY-MM-DD` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | Counts only, for the org admin site's cost per ad: `adsMade` (generations: distinct campaign + minute of AdVault-made creatives), `renders` (AdVault-made creatives, one per format, redos included), `paidAds` ($10 `new_ad` orders paid; not admins, test customers or internal accounts), `internalPaidAds` (the same, internal accounts only). `until` exclusive. |
| GET | `/admin/internal-spend?since=YYYY-MM-DD&until=YYYY-MM-DD` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | Internal accounts (0032) only, for the org admin site's "Internal" tab. `{since, until, accounts: [{label, email, currency, paid: {adBudgetMinor, adsMinor, websiteMinor, siteOfferMinor, videoBundleMinor, planMinor, otherMinor, feesMinor, totalMinor}, planFromWalletMinor, adSpendMinor, campaignsWithSpend, launchedCampaigns, adsMade}]}`. `adBudgetMinor` = paid `payments` top-ups (by `updated_at`); ad/website/offer/bundle = paid purchases by sku (`paid_at`); `planMinor` = plan invoices paid with their own charge (an external `subinv:<id>` top-up credit exists), `planFromWalletMinor` = plan invoices drawn from the ad budget (no separate charge; already inside `adBudgetMinor`); `otherMinor` = `creation_fee` payments. `adSpendMinor` = Google-reported cost from `campaign_daily_metrics` on days in the range (synced hourly, any billing mode). No user ids. `until` exclusive. |
| GET | `/admin/funnel?from=&to=` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | Funnel by traffic source (0057, `lib/funnel`). `from`/`to` = UTC `YYYY-MM-DD`, inclusive; default last 30 days, max 366 days, else **400** `invalid_range`. `{from, to, bySource[], rows[]}`; each row `{day, source, campaign, visits, signups, firstCampaign, firstAd, firstPayment}` (`source`/`campaign` "" = untagged). `visits` = `utm_site_visits` landings that day; the other four are a sign-up COHORT: accounts created that day with that first-touch utm, and how many of them (to date) made a campaign, have a ready ad (`creatives.render_status='ready'`), paid (`purchases` paid/producing/delivered with amount > 0, or a paid `subscription_invoices`). Customers only: admins, internal (0032), marked-test (0046), test-email-domain (example.com/.org/.net, *.invalid), test customers (0030), deleted and SiteVault-origin accounts excluded. Page: `/dashboard/admin/funnel`. Customers get **403** `admin_role_required`. |
| GET | `/admin/funnel-events?from=&to=` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | Read-only step funnel from `funnel_events` (0063). Range rules as `/admin/funnel` (default 30 days; **400** `invalid_range`). `{from, to, perDay[{day,event,events,sessions}], dropOff[{key,sessions,ofFirst,ofPrev}], sessions[]}`: `dropOff` = distinct `anon_id` per step in funnel order (`wizard_step_view:2` style keys); `sessions` = the last 50 anonymous sessions as event-name timelines with relative times (`+12s`), session shown only as a 6-char hash and the user as `signed-in:<hash>`. Page: `/dashboard/admin/funnel-steps`. |
| GET | `/admin/meta-ads-summary?from=&to=` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | Meta (Facebook + Instagram) ads performance for the org admin site's Traffic & stats view (2026-12-15, `routes/adminMetaAds.ts`, no migration). Reads `meta_ad_daily_metrics` (0055) + campaign name/status. `from`/`to` = UTC `YYYY-MM-DD`, inclusive; same range rules as `/admin/funnel` (default 30 days, max 366, else **400** `invalid_range`). `{from, to, currency, campaigns[], byDay[], totals}`; campaign `{campaignId, businessName, label, metaStatus, effectiveStatus, impressions, reach, linkClicks, spend, costPerLinkClick, signups, costPerSignup}` (spend in USD; `reach` is summed per day; `signups` = real customers whose `signup_campaign_id` is that campaign and who were created in the range). Totals only, no PII. Non-admins get **403** `admin_role_required`. |
| GET | `/admin/account-counts` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | Account counts for the org admin site's AdVault section. `{generatedAt, real, test: {total, createdByAdmins, markedByAdmin, testEmailDomain, byOwner: [{ownerEmail, count}]}, internal: {total, labels: [{label, count}]}, admins, members: {real, test, internal, admins: [{email, name?, createdAt, reason}]}}`. Not-deleted accounts, four disjoint groups: `real` = advertisers neither test (0030), marked test (0046) nor internal (0032), same as `/admin/business` customers; `test` = admins' test customers (`createdByAdmins`, `byOwner` per owning admin, `ownerEmail` null if the owner is gone) + accounts marked as test (`markedByAdmin`; one that is also internal counts here only) + accounts on a test email domain (`testEmailDomain`, 2026-12-16: example.com/.org/.net and subdomains, case-insensitive, domain after the last `@`; `*.invalid`; myexample.com and example.com.au are customers; decided at query time, nothing stored; admins stay `admins`); `internal` = 3PandaLabs' own accounts per `internal_label` (null = unlabelled); `admins` = `role = 'admin'`. `members` (2026-12-15) lists who is in each group from the SAME classification as the counts (list length = count), newest first; `reason` is plain English ("customer", "created by admin", "marked as test", "test email domain", "internal product (<label>)", "admin"). It carries emails, so only the Access-protected org admin page may show it; no ids. |
| GET | `/admin/cashflow?since=YYYY-MM-DD&until=YYYY-MM-DD` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | Wallet ledger per UTC month and currency, for the org admin site's "Cash flow by product" table. `{since, until, months: [{month, currency, topupMinor, feeMinor, refundMinor, spendMinor, adjustmentMinor, budgetInMinor}]}`, amounts positive except `adjustmentMinor`. `feeMinor` = AdVault fees (revenue, card- or budget-funded); `budgetInMinor` = topups − fees − refunds = customer ad budget still held (pass-through, never revenue). Every account counted (test/internal too, to match Stripe). No user ids. `until` exclusive. |
| GET | `/admin/recent-renders?limit=10` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | The last renders (1–50): business, format, status/error, and `renderInfo` (engine template/ffmpeg, motion provider, clips made and reused, voice source) plus the script's sticker and people/portrait marks. Ops diagnostics without container logs. |

## Creatives

| Method | Path | Notes |
|---|---|---|
| — | (launch) | `POST /campaigns/:id/launch` (and `/resume`) answer **402 `plan_required`** `{firstMonthIncluded, detail}` when no plan covers now and none could be restarted off-session (see "The plan follows the running ad" below), **402 `plan_pending`** while a just-paid plan checkout's webhook is in flight, **402 `plan_has_no_ads`** on the offer line. Admins (not in test mode) and at_cost accounts are exempt; skipped on `validateOnly`. |
| POST | `/campaigns/:campaignId/creatives/generate` | **202.** Writes the scripts, queues the renders, returns. One creative per requested aspect ratio. **402 `new_ad_payment_required`** (`{display, rendersPerAd}`) for any advertiser (not admin / `at_cost`) whose campaign has no paid `new_ad` with renders left. Spends one of the paid ad's `RENDERS_PER_AD` (3: first + 2 redos, `purchases.renders_used`), given back if generation is refused. No free first ad since 2026-11-13. |
| GET | `/new-ad/quote` | `{required, display, redosLeft}` (on the campaign route; `redosLeft` null when not metered): does this user pay per ad (everyone but admins and `at_cost`), and how much. |
| GET | `/campaigns/:campaignId/new-ad` | `{required, display, order, siteOffer}`: the campaign's latest new-ad order. `siteOffer` (offer combo, `lib/siteOffer`) is `{offered: paid|credit|free, offer, credits, addonDisplay}` when the campaign's link is a SiteVault site with offer text and SiteVault's `offer-status` answered (site live or in grace), else null (hide the box). |
| POST | `/webhooks/stripe` | **The only Stripe endpoint to register.** Routes each event to the payments / purchases / subscriptions handler (which verify the signature); 200 `ignored` for other apps on the shared account and unwanted events. See infra/stripe-setup.md. |
| POST | `/campaigns/:campaignId/new-ad/order` | Opens a $10 checkout. Body `{assetIds, aspectRatios}` is saved on the order; omit it to reuse the last order's. Optional `siteOffer: true` (offer combo): the mode is re-decided from SiteVault's live `offer-status` (`siteOfferQuote`); `paid` adds a second $2 line item "Offer on your website" (`SITE_OFFER_ADDON`, US only) and the order's `amount_minor` is the total; `credit` / `free` add nothing. Recorded in `purchases.site_offer_*` (migration 0023); 409 `site_offer_unavailable` when SiteVault is unreachable or the site can't take it. After the webhook marks it paid, the offer is pushed to SiteVault `POST /api/internal/sites/<slug>/offer` (`payment` advault for paid/free, credit for credit, `ref` = purchase id) without blocking the webhook; failures go to `site_offer_error` and the API's 10-minute sweep retries (max 5 attempts). 409 `ad_included_in_plan` (admin / `at_cost`) / `already_paid` (a paid ad not made yet, or made with renders left) / `campaign_is_live`. Paid via the shared `/webhooks/purchases/:provider`. |
| POST | `/campaigns/:campaignId/site-offer` | Offer combo for admins / `at_cost` (402 `buy_with_new_ad` for everyone else): puts the campaign's offer on its SiteVault site free, as a $0 `sku = 'site_offer'` purchase row (mode `free`), pushed inline. `{purchaseId, pushed}`; 409 `site_offer_unavailable`. `GET /campaigns/:campaignId/website` now also returns `siteOffer: {outcome: updated|pending|retrying|failed, offer} | null` for the latest paid website offer. |
| GET | `/campaigns/:campaignId/website` | `{ siteUrl, editUrl, … }`. `editUrl` is the stored (encrypted) SiteVault edit link when AdVault made the site, else for any SiteVault link SiteVault's key-less `/edit/<slug>`, which signs the owner in with the shared account. No link yet: `accountSite: { siteUrl, state }` when the account already has a website (another campaign's, else **one built on SiteVault**, from SiteVault `GET /api/internal/account-site`; `state` null for ours, SiteVault's `siteState` otherwise), never with `websiteFee`; else `websiteFee` (null = free). Unpaid: `pendingSite`. SiteVault down or without the lookup = no `accountSite` from it (behaviour before 2026-11-16). |
| POST | `/campaigns/:campaignId/website/use-existing` | Links the account's website (see `accountSite`) as `landing_url`, plus its encrypted edit link when AdVault made it (none for a SiteVault-built one). 404 `no_account_website`; **409** `account_website_not_live` (`detail` = its link) for a SiteVault-built site that isn't published there; 409 `campaign_is_live`. |
| POST | `/campaigns/:campaignId/website/builder` | "Make me a website" with SiteVault's FULL builder (2026-11-19). Same refusals as `POST /campaigns/:campaignId/website` (`newWebsiteRefusal`: live, has a link, payment pending, one per account unless admin, 503 unconfigured). Stores the pre-fill on SiteVault (`POST /api/internal/drafts`: name, category, profile phone, campaign town, offer, sticker services/one-liner, ad photos, before & after, own video, owner ids, `awaitingPayment`) and returns `{ builderUrl, draftId, websiteFee }`; `builderUrl` = SiteVault `/embed/new?token=…`, a 60 s single-use create token (`sv-embed-create-v1.` prefix, `purpose: "create"`, binds uid, email, campaign, draft, pay; `lib/sitevault/editorHandoff.ts`). 409/502 `website_builder_unavailable` (test customer with no real email, older/down SiteVault) = the card uses the quick form. `cache-control: no-store`. |
| POST | `/campaigns/:campaignId/website/builder/created` | Body `{ draftId, slug? }`, after the frame's `sitevault:created`. Reads the draft back from SiteVault (`GET /api/internal/drafts/<id>?advaultUserId=`, 404 unless this user's), requires its `campaignId` = this campaign, a result, and the same slug; then the quick create's post-create steps (`recordNewSite`): paid = `sitevault_pending_url` + encrypted edit link + $10 checkout (same reply as the quick create, `?website=paid` return); free = `landing_url`. Idempotent for the same slug. 404 `no_such_website_draft`, 409 `website_not_created_yet` / `website_mismatch` / `campaign_is_live` / `website_exists`. |
| POST | `/campaigns/:campaignId/website` | "Make me a website" (`{ phone, city, hours?, slug?, attest: true }`). 409 `website_exists` / `website_payment_pending` / `campaign_is_live`; **409 `website_exists_for_account`** (`detail` = the site) when the account has one here or on SiteVault, checked before anything is made or charged, and also when SiteVault's create answers 409 `account_has_site` (no site made, no $10 checkout). 400 `website_invalid`, 502 `website_builder_failed`. |
| POST | `/campaigns/:campaignId/website/account-site/delete` | **Admins only, REAL role** (`requireAdmin` + `users.role`; works in "Test as customer", 403 `admin_role_required` for everyone else). Optional `{ siteUrl }` = the link the card showed (409 `account_website_changed` if the account's site is now another). Deletes the account's website (`accountSite`, else a made-but-unpaid one on another campaign) on SiteVault for good (`DELETE /api/internal/sites/<slug>`), then clears `landing_url` / `sitevault_edit_enc` / `site_video_*` / `sitevault_pending_url` on the account's not-launched campaigns that link it and stops pending website/offer sweeps for it. `{ deleted, slug, unlinkedCampaigns }`. 404 `no_account_website`; 409 `campaign_is_live`, `website_in_use_by_launched_campaign` (`detail` = campaign name), `website_has_subscription`, `website_not_your_site`; 502 `website_delete_failed`. `GET .../website` returns `adminCanDelete` / `adminCanMakeAnother` for real admins. |
| GET | `/website/editor` | signed in | "Your website" (`routes/websiteEditor.ts`, 2026-11-19). `{ site: { slug, siteUrl, live, madeHere } \| null, editorUrl }` for the signed-in user's own SiteVault site (`fetchAccountSitevaultSite`; the client never names a slug). For an AdVault-made site (`source = advault`) `editorUrl` = SiteVault `/embed/session?token=…`: a 60 s, single-use handoff signed with `SITEVAULT_INTERNAL_TOKEN` (`lib/sitevault/editorHandoff.ts`; SiteVault checks signature, life, jti and ownership, then opens its embed editor). null for no site, a site built on SiteVault, or SiteVault down. `cache-control: no-store`. |
| GET | `/campaigns/:campaignId/website/ready` | owner | `{ ready, state? }` (`state`: live / loading / unpublished / paused / not_found / unknown, `lib/siteOffer/siteLink`): ready once SiteVault reports the site live (or in grace) AND the page loads (6 s timeout); a non-SiteVault link is always ready. The website card polls it every 4 s and gives up after ~3 min. "Building your website…" shows only for a site just made or paid for on that page; any other link is shown with why it is not live. Launch (dry run included) refuses **409** `website_not_published` / `website_paused` / `website_not_found`; a SiteVault outage never blocks it. |
| POST | `/new-ad/orders/:purchaseId/generate` | Spends a paid order: generates from its saved choices, marks it delivered with `renders_used = 1`. 409 `payment_pending` / `in_progress`; 200 `alreadyGenerated`. |
| GET | `/campaigns/:campaignId/creatives` | |
| PATCH | `/creatives/:creativeId/script` | Hand-edited copy, re-validated against the generator's own schema. Re-queues the render, spending one render (402 `new_ad_payment_required` when none left). 409 `creative_is_upload` for uploaded videos. |
| POST | `/campaigns/:campaignId/creatives/redo` | "Make it again": new script + render from the latest generation's photos, people/portrait marks and formats, **replacing** the previous AdVault-made creatives (launch uses every ready one; uploads stay). Spends one redo (402 `new_ad_payment_required` when none left; a paid new version via `/new-ad/order` also replaces). 409 `campaign_is_live` / `nothing_to_redo` / `already_rendering` / `photos_deleted`. |
| POST | `/creatives/:creativeId/retry` | Free, **failed renders only** (409 `not_failed` otherwise, so it can't be a free re-render). 409 `already_rendering`. |
| POST | `/creatives/download-url` | Authorized by the key's `campaigns/<id>/` prefix. |
| POST | `/campaigns/:campaignId/creatives/upload-url` | "Use my own video". Any user, own campaigns only. Body `{width, height, durationSeconds}` (read in the browser); refuses non-9:16/16:9, <720p, and lengths outside **6–60s** for customers (5–180s for admins). Returns `{creativeId, uploadUrl, contentType}` for a PUT to R2. |
| POST | `/campaigns/:campaignId/creatives/upload` | Confirms the PUT. Body adds `creativeId` and **`rightsAttested: true` (required)**; who/when is stored. HEADs the object (exists, video/mp4, ≤200 MB), inserts a `kind='upload'` creative already `ready`. A customer's is `reviewStatus: 'pending_review'`, is **not** published to YouTube and pings ops (ntfy); an admin's is `approved` and queues the YouTube upload. 201. **One per shape** (2026-11-19): a second video is allowed only in the OTHER shape; the same shape is 409 `already_uploaded` (also checked at upload-url). The owner's video replaces AdVault's reformat copy in that shape (row, render job and R2 files removed, under a campaign row lock); 409 `upload_in_progress` / `creative_is_live` if that copy is mid-YouTube-upload or in a Google ad. |
| DELETE | `/creatives/:creativeId` | Uploads only, own campaigns. 409 `creative_is_live` once the campaign/ad exists at Google, `upload_in_progress` mid-publish. Deletes the row (jobs cascade) and the R2 object; a YouTube copy, if any, stays. 204. Also removes AdVault's reformat copies made from it (and their files); removing one of two own videos re-queues the copy for that shape. |
| POST | `/creatives/:creativeId/youtube-upload` | (in youtube.ts) now also 409 `video_pending_review` / `video_rejected` for an upload not approved. `/youtube/backfill` skips them. |

## Admin: uploaded-video review

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/admin/video-reviews?status=pending_review` | admin session, or `ADMIN_ANALYTICS_TOKEN` bearer | `{status, videos[]}`, `status` one of `pending_review` (default, oldest first) / `approved` / `rejected` (newest first), max 100. Each: business, campaign, owner email, landing URL, aspect, duration, size, attestation time, review fields, and a 10-minute `videoUrl`. |
| POST | `/admin/video-reviews/:creativeId` | same | Body `{decision:'approve'}` or `{decision:'reject', reason}`. Only from `pending_review` (409 `already_reviewed` / `not_reviewable`; 400 `reason_required`). Approve queues the YouTube upload. Records `reviewed_by` (null for a token caller) and `reviewed_at`. |
| GET | `/admin/users?q=` | admin session only (role re-read from the database; never the token) | `{users[]}`: live accounts, admins first then newest, max 50; `q` matches email, name or business. Each: id, email, displayName, businessName, role, signupApp, createdAt. Page: `/dashboard/admin/users`. |
| POST | `/admin/users/:id/role` | same | Body `{role:'admin'|'advertiser'}`. 409 `own_role` (can't change your own), `last_admin` (never removes the last admin), `deleted_user`, `same_role`; 404 `not_found`. Serialised by an advisory lock. Applies at the user's next sign-in or token refresh. Rules: `lib/adminUsers/policy.ts`. |
| GET | `/admin/internal-campaigns` | admin (DB role) | `{campaigns[]}` id, name, owner label, status, createdAt, youtubeLaunched, metaStatus: campaigns owned by `users.is_internal` accounts, newest first. GET `/campaigns/:id` (+ `/creatives`, `/metrics`, `/results`, `/creatives/download-url`) also lets an admin (not test-as-customer) read these (`loadCampaignForViewer`); the detail adds `internalView:{ownerLabel}`. Every write stays owner-only. `META_ADS_MODE=internal` lets internal accounts use Meta on their own campaigns; `/meta-ads/status` returns `{enabled, mode, allowed, configured}`. |
| GET | `/admin/internal-accounts` | same | `{users[]}` (same shape as `/admin/users`, plus `isInternal`, `internalLabel`): live accounts with `users.is_internal` (0032). |
| POST | `/admin/internal-accounts` | same | Body `{email, internal: boolean, label?}` (email case-insensitive, label ≤60). Marks / unmarks 3PandaLabs' own account; unmarking clears the label. 404 `not_found`, 409 `test_customer`. Changes NO price, gate or launch: only revenue reporting, Stripe `internal=1` metadata and "INTERNAL · " names. Page: `/dashboard/admin/users` ("Internal accounts"). |
| GET | `/admin/test-accounts` | same | `{users[]}` (same shape, plus `markedTest`): live accounts with `users.marked_test` (0046). |
| POST | `/admin/test-accounts` | same | Body `{email, test: boolean}` (email case-insensitive). Marks / unmarks an ordinary account as ours (Play reviewer demo login, our QA). 404 `not_found`, 409 `test_customer` (already a test customer), 409 `admin_account`. Changes NO login, price, gate or launch (unlike `test_owner_id`): only keeps it out of real customers, revenue and traction (`/admin/business`, `/metrics`, `/admin/ad-production`) and counts it under `test.markedByAdmin` in `/admin/account-counts`. Page: `/dashboard/admin/users` ("Test users"). |

Launch answers **409 `video_pending_review`** while any of the campaign's uploads awaits review (dry run included), and **409 `video_rejected`** when rejected uploads were the only videos; rejected uploads are otherwise left out of the ad.

Campaign rows also carry Google's own review of the launched ad — `googleAdApprovalStatus`, `googleAdReviewStatus` (raw `ad_group_ad.policy_summary` enums), `googleAdPolicyTopics`, `googleAdPolicyCheckedAt` — copied hourly by the renderer.

## Client attestation & compliance (2026-11-20, migration 0043, `lib/compliance`)

**The two ticks.** `POST /campaigns/:id/new-ad/order`, `POST
/campaigns/:id/creatives/generate`, `.../creatives/redo`, `.../creatives/upload`
(confirm) and `POST /campaigns/:id/launch` (dry run included) need
`attestation: {accuracy: true, media: true, version}` (`ATTESTATION_VERSION`),
else 400 `attestation_required` (the order refuses BEFORE any purchase row or
Stripe call). Admins are not exempt. Each accepted press appends an
`ad_attestations` row (action, exact text + version, IP = `cf-connecting-ip`
else `req.ip`, user agent, content snapshot: business fields, offer, badges,
extras, before/after, asset keys, creatives with scripts and video keys). The
paid order's later `POST /new-ad/orders/:id/generate` asks for nothing new and
records a `generate` row under the ORDER's text. `POST /campaigns/:id/website`
records its ownership tick as action `website`.

**Terms.** `GET /auth/me` returns `terms {accepted, current, ok}`; `POST
/auth/me/terms {version}` (409 `terms_version_mismatch` unless current) appends
to `terms_acceptances`; `POST /auth/register` records it when the body carries
`termsVersion` = current. Order / generate / redo / launch answer 409
`terms_not_accepted` until the current `TERMS_VERSION` is accepted.

**Wording review.** POST/PATCH `/campaigns`, `PUT /campaigns/:id/offer`, script
edits and every generation re-check the ad text against the REVIEW rules
(`lib/compliance/claimRules.ts`) into `campaigns.compliance_status` /
`compliance_reasons`. `needs_review`: the ad can be made, launch answers 409
`needs_review {reasons}`.

**Takedown.** `compliance_status = taken_down`: launch, resume, generate, redo,
new-ad order, the paid-order generate, script edit, retry and upload answer 409
`ad_taken_down`; DELETE of the campaign too (it stays on record).

Public (no session):

| Method | Path | Notes |
|---|---|---|
| GET | `/reports/ad/:publicId` | `{status: "active", businessName}` / `{status: "removed"}` / 404 |
| POST | `/reports` | `{ad, reason, details?, email?}`; 201; 404 unknown; 409 `ad_removed`; 429 after 5 per IP per hour; pings ops |

Admin (session with admin JWT role AND `users.role = admin`):

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/reports?status=open\|dismissed\|actioned` | report queue with campaign + owner |
| POST | `/admin/reports/:id/dismiss` | 409 `not_open` |
| POST | `/admin/campaigns/:id/takedown` | `{reason}`: Google pause (managed accounts), YouTube videos private (needs the `youtube` scope; else ops are told), open reports actioned, ops alert; 409 `already_taken_down` |
| GET | `/admin/compliance` | `{needsReview, takenDown}` |
| POST | `/admin/compliance/:id/approve` | every current phrase approved, status ok; 409 `not_needs_review` |

**Follow-up (not built):** a takedown does NOT remove the launch video already
pushed to the customer's SiteVault website (`lib/siteVideo`); the ops alert says
to remove it by hand. SiteVault needs a delete-video internal route first.

## Google Ads

| Method | Path | Notes |
|---|---|---|
| GET | `/ad-accounts` | `{ configured, managedOffered, accounts }` — `configured` is false until Google Ads credentials are set; `managedOffered` says AdVault can create and pay for an account itself (platform billing). |
| GET | `/ad-accounts/google/authorize-url` | 503 `google_ads_not_configured`. Issues the signed, single-use state. |
| POST | `/ad-accounts/google/callback` | Exchanges the code server-side. May return `{ needsSelection, customerIds }`. |
| POST | `/ad-accounts/managed` | Creates an MCC child. Body `{ billingMode, campaignId? }` — `billingMode` required when both modes are offered, refused when the requested one is not; `campaignId` sizes the first Mercury card limit. If Google refuses creation (`CREATION_DENIED_INELIGIBLE_MCC`, MCC under $1,000 of linked spend), a platform request still returns 201 with a `customerId: null`, `provisionStatus: 'pending'` row and the operator creates the account by hand (see infra/managed-billing.md). Platform accounts are created in USD, get a Mercury card and an operator alert, and wait in `billingLinkStatus: 'pending'` until the card is on (see infra/managed-billing.md). Idempotent per user. 503 `google_ads_mcc_not_configured`. |
| DELETE | `/ad-accounts/:adAccountId` | Revokes at Google best-effort, then deletes the row. The managed child is **not** deleted at Google. |

`ad_accounts` responses are shaped exclusively by `toPublicAdAccount()` in
`routes/adAccounts.ts`. **No route may return a token or any part of one.**

## Billing mode — the onboarding branch

`ad_accounts.is_managed` says whether AdVault provisioned the account;
`ad_accounts.billing_mode` says **whose card Google charges**. They are
independent, and conflating them is what made the customer-funded MCC child
inexpressible in the original design.

| Method | Path | Notes |
|---|---|---|
| GET | `/ad-accounts/billing-options` | `{ modes, prompt, mccConfigured }`. `prompt` is true only when both modes are offered — that is what decides whether the wizard shows a choice step. |
| GET | `/ad-accounts/:adAccountId/billing-status` | Polls Google for the invitation and, decisively, for a funded `billing_setup`. Answers from the row without a Google call when the account cannot change. `polling` goes false when terminal. |
| POST | `/ad-accounts/:adAccountId/billing/resend-invite` | 409 when the account has no invitation to resend or billing is already live. 502 when Google refuses. |
| POST | `/ad-accounts/:adAccountId/billing-mode` | Switches modes. 409 `unsupported_switch` on a brought-your-own account — there is nothing to attach our billing to. |
| GET | `/billing/summary` | Ad spend AdVault fronted, separately from AdVault's own fees. `passThrough` is `null` (not zero) for a customer-funded advertiser, so "not applicable" is distinguishable from "nothing yet". `passThrough.byPlatform` = `{google:{adSpendMinor,display}, meta:{adSpendMinor,display}}`, the soft split of the same total by `ledger_entries.platform` (migration 0060; Meta rows exist only with `META_SPEND_DEBIT=on`, default log-only). |
| GET | `/wallet` | The ad budget: `{ balanceMinor, currencyCode, display, budget, entries }`. `budget` (2026-11-19, `lib/wallet/runway.ts`) drives the dashboard / campaign-page banners from live and paused-for-funds **platform-billed** campaigns: `{ state: idle\|ok\|low\|protecting\|empty, daysLeft, liveDailyMinor, liveCampaignIds, pausedForFunds: [{id,name}] }`. `daysLeft` = floor(balance / sum of live daily budgets), at least 1 while money is left; `low` = under max(2 days, $10); `protecting` (2026-11-28) = a campaign is paused for funds while money is left (under the 2x headroom); `empty` = the balance is gone (<= 0). Funds-paused campaigns whose run has ended are not counted. `cache-control: no-store`. |
| POST | `/wallet/topup` | Opens a top-up checkout. Body `{ amountMinor, purpose?, campaignId? }`; with the caller's own `campaignId`, checkout returns to that campaign page instead of `/dashboard/wallet`. The UI offers $35 / $50 / $100 / custom. **400** `topup_below_minimum` `{minMinor, currencyCode, detail}` for a `topup` under $35 / ₹2,000 (`minTopupMinor`, the first preset; since 2026-11-20 server side, was UI only), checked on the REQUESTED amount before test mode charges 50 cents; `creation_fee` is exempt. On the paid webhook the card unfreezes and `resumeFundedCampaigns` (lib/billing/resume.ts, not awaited) re-enables at Google every campaign the empty wallet paused (`paused_for_funds_at`) that the balance again covers (2 x the ads already live + 3 days (MIN_FUNDED_DAYS) of each restarted one, 2026-11-28); the renderer's hourly spend sync retries. Campaigns paused for any other reason are never touched. |

**There is no Google Ads API that adds a payment method.** `BillingSetupService`
can only point an account at a payments account that already exists. So
`billing_mode = 'platform'` is fully automatic (we attach the MCC's payments
account), and `'customer'` is not automatable at all — the advertiser accepts an
invitation and enters a card in Google's own UI, and the only signal we get is
polling for a `billing_setup`. Do not add a "mark as done" control.

Deployment config: `ADVAULT_BILLING_MODES` (`platform`, `customer`, or both,
comma separated; defaults to both). Platform is additionally gated on the MCC
being configured. An unparseable value falls back to both rather than taking
signup offline.

## The plan follows the running ad (2026-11-19, migration 0038, `lib/planBilling`)

"$20 a month plus your monthly ad budget (from $35) while your ad is running ("from $55 a month", 2026-11-19; the customer chooses the budget, whole dollars, min $35, and can change it anytime from the next invoice; the ad budget is credited to the wallet with each paid month, none when Google bills the customer's own card). Pause anytime: no fee while paused." First month included with the first ad, once per account.

| Method | Path | Notes |
|---|---|---|
| POST | `/subscription` | Body `{ planKey, campaignId?, adBudgetMinor? }`. `adBudgetMinor` (evergreen): the chosen monthly ad budget, whole dollars, min 3500 (400 `budget_below_minimum` / `budget_not_whole_dollars` / `budget_too_large`); default 3500. Response adds `amountMinor`, `budgetRechargeMinor`, `chargedTodayMinor`, `renewalMinor`, `renewsOn` (for "Renews at $X/month from <date>"). Sets `users.plan_choice = 'monthly'`. With `campaignId` (the caller's own; else 404) checkout returns to that campaign page (`?subscribed=1`). For `us-evergreen` when `users.plan_first_month_used_at` is NULL: **the included month**, a Stripe trial (`subscription_data[trial_end]` = the first period's end), $0 invoice, `subscriptions.first_month_included`/`included_until`; the response has `firstMonthIncluded: true`. Paying that $0 invoice (webhook) sets `plan_first_month_used_at` (once). An open but unpaid (`pending`) plan is replaced (its checkout session expired) instead of 409 `already_subscribed`. |
| GET | `/subscription` | Adds `plan: {firstMonthAvailable, adRunning, choice}` and `subscription.includedUntil` (only while the included month lasts). |
| PUT | `/subscription/choice` | Body `{ choice: 'monthly' \| 'once' }` (0041). "Just this once" / "Stop renewing" = `once`: no plan needed to launch or run (wallet gates still apply), a live plan stops at its period end (`cancel_at_period_end`) and is never restarted or un-stopped. `monthly` = Keep it running: takes a stop back while an ad runs; with no live plan answers `checkoutRequired: true` (then `POST /subscription`, charged that day once the included month is used, which the first one-time launch does). 200 `{choice, checkoutRequired, renews, servesUntil}`. |
| PUT | `/subscription/ad-budget` | Body `{ amountMinor }`. Changes the monthly ad budget from the next invoice (Stripe item quantity, `proration_behavior=none`; nothing charged now). 200 `{ok, budgetRechargeMinor, effectiveFrom, testMode}`; 400 as above; 404 `no_subscription`; 409 `no_monthly_budget` (customer-billed, other lines) / `plan_pending`; 502 `stripe_error`. Test mode: validated, nothing changes (the test charge stays 50 cents). |
| POST | `/subscription/cancel` | **409 `plan_follows_ads`** for the plan while an ad runs (the sync would undo it; pausing the ad is how to stop paying). |
| POST | `/campaigns/:campaignId/pause` | Owner. An ad already paused for funds stays paused and loses `paused_for_funds_at` (200 `alreadyPaused`; the owner's pause wins, so no banner and no auto-restart). Pauses a launched, live campaign at Google (status PAUSED via the MCC; managed accounts only, else 409 `ad_account_unavailable`), sets `status = 'paused'`, syncs the card limit, then `syncPlanBillingForUser`: with no other ad running the plan stops at the end of its paid period. `{campaign, plan}`. 409 `not_running`; 502 `google_ads_error` (row unchanged). Already paused = 200 `alreadyPaused`. |
| POST | `/campaigns/:campaignId/resume` | Owner. Re-enables a paused launched campaign: 409 `campaign_ended` past `ends_on`, 402 `insufficient_funds` `{balanceMinor, requiredMinor, shortfallMinor, otherLiveCount, currencyCode, detail}` (platform accounts; since 2026-11-28 the spend sync's rule: balance >= 2 x the daily budgets of the account's OTHER live ads + 3 x this ad's, so with nothing else live it is launch's 3 days; `detail` says how much to add, or to pause another ad), then the plan gate (`ensurePlanForRunning`: a stopping plan inside its period passes and is un-stopped, no charge; a plan whose period is over is restarted off-session with the saved card; else 402 `plan_required`), then ENABLED at Google, `status = 'live'` (clears `paused_for_funds_at`), sync. `{campaign, plan, planRestarted}`. Already live = 200 `alreadyRunning`. |

How it maps to Stripe (`lib/planBilling/index.ts`, pure rules in `policy.ts`):
- **Running** = `status = 'live'` AND a Google campaign AND `ends_on` NULL or >= today (UTC). Paused for any reason, ended by its end date, or never launched = not running. No Google call.
- **No ad running** → `cancel_at_period_end=true` on the Stripe subscription (and locally). The paid period is served out; Stripe then ends it (`customer.subscription.deleted` → `canceled`).
- **An ad runs again inside the paid period** → `cancel_at_period_end=false`. No charge.
- **An ad runs after the period ended** → a NEW Stripe subscription on the same customer with the previous plan's card (`payment_behavior=error_if_incomplete`, charged now, same metadata/test/internal tags; test mode uses an inline 50-cent price on the previous product), recorded paid immediately with the same `stripe:in_…` ref the webhook later brings. No saved card / decline → 402 `plan_required` (checkout).
- `syncPlanBillingForUser(userId)` is the one function: called after launch, pause, resume, a plan payment, and a top-up that restarted an ad (`resumeAfterTopUp`), and by an API sweep every 10 minutes for everyone with a live plan or live campaign (covers the renderer's own changes: empty-budget pauses, end dates, hourly auto-restart; the renderer has no Stripe key). The renderer's auto-restart only switches an ad back on when a plan covers now (`planAllowsRunningFor`).
- Stripe's first payment arrives twice (`checkout.session.completed` and `invoice.paid` with `billing_reason: subscription_create`); the second copy is a duplicate (`firstPayment`), never month two (before 0038 it opened and paid month two). `sub_`/`cus_` ids are stored from either (`provider_subscription_ref`/`provider_customer_ref`; older rows resolve them from the `cs_` session on first use). `parent.subscription_details` (Stripe API 2025-03-31+) is read too.
- The plan fee is always externally funded (`feeFunding('evergreen', *) = external`): it never draws on the ad budget.
- Account deletion also cancels the Stripe plan immediately.

## Launch

| Method | Path | Notes |
|---|---|---|
| POST | `/campaigns/:campaignId/launch` | **The only route in this codebase that spends money.** Body `{ adAccountId, validateOnly?, videoOnWebsite? }`. `videoOnWebsite` (default true, SiteVault sites only) sets `campaigns.site_video_wanted`; after a real launch the ad video is pushed to SiteVault `POST /api/internal/sites/<slug>/video` without being awaited (`lib/siteVideo`, API sweep retries every 10 minutes, up to 5 attempts). Builds a **Demand Gen** campaign in one atomic Google request: PAUSED for customer-billed and BYO accounts, ENABLED for platform-billed ones (the customer has no Google access to switch it on). `validateOnly: true` is a dry run: Google checks everything, nothing is created, and the billing and wallet gates are skipped. Re-checks the targeting rules first (**409** with the same codes as POST `/campaigns`, dry run included). Demographic filters become one `Audience` (age/gender/parental/income dimensions) attached to the ad group (`audienceSetting.useAudienceGrouped`); languages are `language` criteria. Real estate targets a `proximity` campaign criterion around `targetAddress` (campaign created with `demandGenCampaignSettings.upgradedTargeting: false`). Response adds `radiusMilesAroundAddress` (null for ZIP campaigns) and `audienceFiltersApplied`. A real-estate listing ad with an open house ends on the open-house day (Google `end_date_time`, the earlier of that and the run length; `lib/realty`), and **409** `open_house_over` once that day has passed (UTC, dry run included). |

Two guards run in order, and they ask different questions. The **billing gate**
asks whether Google will accept spend on this account at all; the **wallet
guard** asks whether we can afford it, and applies only to
`billing_mode = 'platform'`.

Failure codes worth handling in a client: `google_ads_not_configured` (503),
`ad_account_revoked` (409), `billing_not_configured` (409),
`billing_link_failed` (409), `provisioning_incomplete` (409),
`billing_setup_pending` (409, waiting for the operator's card), `currency_mismatch` (409),
`insufficient_funds` (402), `no_ready_creatives` (409), `already_launched` (409),
`video_pending_review` (409), `video_rejected` (409),
`no_resolvable_zip_codes` (400), `logo_required` (409), `logo_invalid` (409,
with `reason`), `manager_account` (409), `google_ads_error` (502, `detail`
lists Google's per-field reasons), `budget_below_minimum` (409, with
`minDailyBudgetMinor`, `currencyCode` and a plain `detail`).

`budget_below_minimum` is checked right after `already_launched`, dry run
included, against the currency's floor (`minDailyBudgetMinorFor` in
`lib/pricing`: **$5/day USD**, Google's Demand Gen per-day minimum; ₹100/day
INR). Campaigns saved while the floor was $1 (2026-11-10 to 2026-11-19) hit it;
PATCH `dailyBudgetCents` fixes them (POST/PATCH `/campaigns` refuse a budget
under the floor, PATCH with 400 `budget_below_minimum`). Google's own
`BUDGET_BELOW_PER_DAY_MINIMUM` is mapped to the same 409 (with Google's
minimum), and the campaign is not marked failed.

Run length (migration 0033): a campaign with `run_days` 7 or 14 gets
`endDateTime: "<last day> 23:59:59"` on the Demand Gen campaign create
(`end_date_time`, which replaced the date-only `end_date` in v23; account time
zone). The last day is today's UTC date + run_days - 1 (`runEndDate` in
`lib/pricing`), stored as `campaigns.ends_on`; Google stops the campaign by
itself. `run_days` NULL sends no end date (always on). The daily budget is
unchanged either way.

`billing_not_configured` is the one that matters most: without it, launching
into a customer-funded account with no card **succeeds** and the campaign then
silently never serves.

The campaign is created **PAUSED** at Google. The response's `note` says so, and
`zipCodesRequested`/`zipCodesTargeted` report how many ZIPs Google actually
recognised.

## Meta ads (internal products; invited customers only in allowlist mode; `lib/metaAds`, migrations 0055 + 0056 + 0058)

Off unless `META_ADS_MODE=admin` (admins) or `internal` (admins + `users.is_internal`
accounts on their OWN campaigns). **An ordinary customer account is refused on every
route below** (403 `admin_role_required`; `/meta-ads/status` says `enabled:false`),
whatever the mode (`metaCallerDecision`, tested in `routes/metaManaged.test.ts`),
**except** `META_ADS_MODE=allowlist` (2026-12-19, migration 0058): that is admins +
internal accounts + a customer whose `users.meta_ads_enabled` an admin set, who gets the
internal viewer's flow (send for approval, pause, read their own campaign) and nothing
else. Anyone not invited still gets 403 `admin_role_required`. An invited customer on an
excluded business type (real estate, credit/financial, employment, politics, health,
cosmetic/weight loss, alcohol, gambling, crypto, adult, firearms/tobacco/cannabis, MLM,
or an ad with before/after photos) gets **403 `category_not_available`** with `reason`
(`lib/metaAds/restricted.ts`) on request-approval, validate (as an issue), draft and
go-live. Default mode is off; deploying changes nothing.
Order of checks: signed in, caller allowed (DB role / `is_internal`), flag (403
`meta_ads_not_enabled`), credentials (503 `meta_ads_not_configured`), campaign owned by
the caller, or (admin) by an internal account / admin (else 404). Everything is created
PAUSED; spend is internal (no wallet, no plan billing); `campaigns.status` is never
touched. All ads run from the shared AdVault Page / Instagram account; viewers never
connect Meta. Meta failures come back as plain sentences (`detail`, plus `reason`:
policy / payment / account_restricted / token / rate_limit / other), never Meta's text.

Viewer (internal) routes:
- `GET /meta-ads/status` -> `{enabled, mode?, allowed?, admin?, configured?}`.
- `GET /campaigns/:id/meta` -> `{status, display:{state,label,reason}, approval:{status,reason,...}, ids (admin only), adAccountId (admin only), error, metrics}`. `display.state`: not_started, pending_approval, approval_rejected, approved_setting_up, waiting_review, live, paused, rejected, account_problem, failed.
- `POST /campaigns/:id/meta/request-approval` -> internal non-admin only (admin: 409 `admin_uses_direct_flow`). Runs validate server-side (409 `meta_validation_failed` + `issues`), stores `meta_approval_status=pending_approval`. 409 `already_pending` / `already_approved` / `already_on_meta`. A rejected request can be sent again.
- `POST /campaigns/:id/meta/pause` -> owner or admin, always allowed (works even if the ad account was paused).

Admin routes (real admin only; internal viewers get 403):
- `POST /campaigns/:id/meta/validate` -> dry run, creates nothing (local checks incl. category policy, budget limits, account headroom, account read, Meta `validate_only`).
- `POST /campaigns/:id/meta/draft` -> picks (and saves in `campaigns.meta_ad_account_id`) the pool account with the most headroom, uploads the MP4, creates the paused campaign, ad set, creative, ad. 409 `meta_already_drafted`, `meta_no_account_available`, `meta_account_cap_reached`; 403 `category_not_available`; resumes after a failure; 202 `meta_video_processing` = retry shortly.
- `POST /campaigns/:id/meta/go-live` body `{confirm: true}` -> activates a draft. 409 `meta_account_unavailable` when its account is paused/disabled; re-checks category, budget limits and the account's daily cap.
- `GET /admin/meta-approvals?status=pending|needs_draft|rejected|all` -> approval queue (internal accounts' campaigns).
- `POST /admin/meta-approvals/:campaignId` body `{decision:"approve", goLive?:boolean}` or `{decision:"reject", reason}` (reason required, max 500, shown to the viewer). Approve creates the PAUSED draft and goes live ONLY with `goLive:true`; if the draft fails the approval stands and approving again retries. 409 `already_reviewed`, 400 `reason_required`, 409 `not_reviewable`. Same state machine as upload review (`lib/uploads/review.ts`).
- `GET /admin/meta-allowlist` -> `{mode, users:[{email}]}`; `POST /admin/meta-allowlist` body `{email, enabled}` -> `{email, enabled}`. Admin only (403 `admin_role_required`), 403 `meta_ads_not_enabled` while the mode is off, 404 `not_found`, 409 `already_has_access` (admin / internal) or `test_customer`. Only has an effect while `META_ADS_MODE=allowlist`; removing someone does NOT pause their running ads.
- `GET /admin/meta-ad-accounts` -> `{fallbackToEnv, accounts:[{adAccountId, pageId, instagramActorId, status, dailySpendCapCents, usedCents, headroomCents, notes, source}]}`. Empty pool = the env account (`source:"env"`).
- `POST /admin/meta-ad-accounts` body `{adAccountId, pageId?, instagramActorId?, dailySpendCapCents?, notes?}` -> 201 (409 `account_exists`).
- `PATCH /admin/meta-ad-accounts/:adAccountId` body `{status?: active|paused|disabled, dailySpendCapCents?, notes?}`. Paused/disabled accounts are never allocated; ads already on one show `account_problem`.

Special categories: HOUSING for admin/internal owners (`special_ad_categories=[HOUSING]`, no age/gender/ZIP, radius 15-50 miles around the target address); CREDIT / EMPLOYMENT / SOCIAL_ISSUES blocked for everyone (`category_not_available`, "not available yet"); non-internal owners get nothing (`meta_not_available`) unless they are on the allowlist (allowlist mode), where the deny list above applies and HOUSING is refused too.

Status sync: the renderer's hourly Insights sync also reads each ad's `effective_status`, `ad_review_feedback` and `issues_info` (one Graph call per ad account per 50 ads) into `campaigns.meta_effective_status` / `meta_review_feedback`.

## Error shape

`{ "error": "<code>" }`, plus `details` on a Zod validation failure and `detail`
on a launch failure. Postgres `23505` maps to 409 `conflict`; `23514` (a CHECK
constraint) maps to 400 `invalid_request`.

## Contact

- `POST /contact` (public) `{name, email, subject, message, website?, site?}` (`site: "3pandalabs"` = the company site's form, emailed to `ORG_CONTACT_EMAIL`, default 3pandas@; 3pandalabs.com is allowed by CORS on this route only) -> 204 once the email is accepted. `website` is a honeypot. 400 invalid, 429 `rate_limited`, 503 `mailer_unavailable`. Signed-in callers (optional bearer) are named in the email. Nothing is stored.
- `POST /internal/sitevault/contact` (bearer `SITEVAULT_INTERNAL_TOKEN`) `{name, email, subject, message, userId?}` -> 204: SiteVault's contact form, emailed to `SITEVAULT_CONTACT_EMAIL` (default sitevault@). Same hourly total as `POST /contact`.


## India pilot (admin-only, INDIA_PILOT_MODE=off|admin; docs/india-pilot.md)

- `GET /india-pilot/status` (auth): `{ enabled, region }`; `enabled` only for admins / admin test customers in mode admin.
- `GET /admin/india-pilot` (admin): flag state, limits, test customers. 404 when mode is off, 403 for non-admins.
- `POST /admin/india-pilot/test-customers` (admin): new region IN test customer `{ name, phone? }`.
- `POST /admin/india-pilot/test-customers/:id/region` (admin): `{ region }`, own test customers only, 409 `region_locked` after a campaign.
- `POST /auth/register` takes `region`; `GET /auth/me` returns it. IN accounts: INR campaigns with the India floor, customer billing only, every AdVault charge path refuses with 403 `india_pilot_no_charge`.
