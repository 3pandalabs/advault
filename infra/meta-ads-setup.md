# Meta (Facebook + Instagram) ads setup

Ads for 3PandaLabs' own products (admins; with `META_ADS_MODE=internal` also our own `is_internal` accounts, on their own campaigns only; with `allowlist` also customers an admin invited, see "Allowlist mode"; every other customer never). Code: `api/src/lib/metaAds`,
routes `api/src/routes/metaAds.ts`, migration 0055. Off until you finish this.

Known (non-secret) values: ad account `1171951011894209`, AdVault Facebook Page
`1487557907766034`, Instagram account `advaultads`.

## 1. Create the system user and token (Meta Business Settings)

1. business.facebook.com > Business Settings > Users > **System users** > Add.
   Name `advault-ads`, role **Admin** (or Employee with the assets below).
2. **Add assets** to that system user: the ad account `1171951011894209`
   (Manage campaigns), the AdVault Facebook Page `1487557907766034`
   (Create ads), and the Instagram account if it is linked to the Page.
3. Generate a token for an app of ours (any app in the Business with the Marketing
   API use case). Permissions: **ads_management**, **ads_read**,
   **business_management**, and **pages_read_engagement**. Choose "never expires".
4. Copy it once into a password manager. Never commit it. Do not reuse the
   WhatsApp token.
5. The ad account needs a funding source (the 3PandaLabs Mercury card) and the
   Page must have accepted Meta's terms for ads.
6. Housing: Meta may ask the first time for the ad account to accept the
   special ad categories policy. Accept it in Ads Manager.

## 2. Set env in Coolify (advault-api AND advault-renderer)

```
META_ADS_MODE=admin
META_ADS_ACCESS_TOKEN=<system user token>
META_ADS_AD_ACCOUNT_ID=1171951011894209
META_ADS_PAGE_ID=1487557907766034
META_ADS_INSTAGRAM_ACTOR_ID=<optional Instagram account id>
META_ADS_API_VERSION=v21.0
```

Redeploy both. The API serves the routes; the renderer pulls Insights hourly.

## 3. Try it

Sign in as an admin, open an internal account's campaign (one with a rendered
video), card **Facebook & Instagram (admin)**: **Validate**, then **Create
draft (paused)**, check it in Ads Manager, then **Go live**. Pause any time.

Real-estate campaigns: the radius must be at least 15 miles, with no age,
gender or ZIP targeting. Validate says so plainly.

## 4. Managed flow: pool, approval, caps (migration 0056)

Customers never connect Meta: every ad runs from the shared AdVault Page and
Instagram account with the business name in the video and text. For now it is open to
**internal products only** (`META_ADS_MODE=internal`); any other account is refused
on every route.

- **Ad account pool.** Admin page `/dashboard/admin/internal-campaigns` ("Meta ad
  accounts") or `GET/POST/PATCH /admin/meta-ad-accounts`. Fields: ad account id,
  optional Page / Instagram override, status `active|paused|disabled`, daily cap.
  New ads go to the active account with the most headroom (cap minus the daily
  budgets of live / being-created campaigns). **While the table is empty the env
  account is used, exactly as before.** To start a pool, add the env account
  (`1171951011894209`) too: once any row exists, only rows are allocated. All
  accounts must be assigned to the same system user (same token). A paused or
  disabled account is never allocated; ads already on it show "Account problem" and
  cannot go live (they can always be paused).
- **Approval.** In internal mode an internal viewer sees **Send for approval** (it
  runs the validation on the server and creates nothing at Meta). Admins approve on
  the same admin page: **Approve** creates the PAUSED draft, **Approve and go live**
  also turns it on (explicit). **Reject** needs a reason the viewer sees; they can fix
  and send again. Admins keep Validate / Create draft / Go live / Pause; viewers can
  always Pause their own ad.
- **Guardrails.** Special categories: HOUSING allowed for internal/admin owners (its
  usual targeting rules); credit, employment and social issues/politics blocked with
  "not available yet". Per-campaign daily budget limits and the per-account cap are
  checked at validate, create and go-live. Meta errors are shown as plain sentences.
- **Status.** The hourly sync (renderer) reads each ad's `effective_status` and review
  feedback; the card shows waiting for review / live / paused / rejected (with the
  reason) / account problem.

Env (all optional, defaults shown):

```
META_ADS_MIN_DAILY_BUDGET_CENTS=500     # per campaign
META_ADS_MAX_DAILY_BUDGET_CENTS=5000    # per campaign
META_ADS_ACCOUNT_DAILY_CAP_CENTS=20000  # default cap for the env account / new pool rows
META_ADS_BRANDING_LINE=on               # "Ad made with AdVault" line; off removes it
```

## Allowlist mode: invited customers (PR 1 of the customer plan, 2026-12-19)

`META_ADS_MODE=allowlist` = admins + internal accounts + customers an admin invited
(`users.meta_ads_enabled`, migration 0058, default false for everyone). Deploying the
code changes nothing: the mode stays `off` until the env is set, and nobody is invited
until an admin does it. Invited customers use the same flow as internal accounts: **Send
for approval**, an admin approves a PAUSED draft, and **Go live** is a separate confirmed
admin press. Every existing safety (approval of each ad, paused creation, compliance
gate, takedown) is unchanged.

Invite / remove (admin session only, never self-serve; refused for admins, internal and
test accounts):

```
POST /admin/meta-allowlist   {"email": "<account email>", "enabled": true}
GET  /admin/meta-allowlist   -> who is invited
```

Refused for invited customers, with 403 `category_not_available` + a `reason`
(`lib/metaAds/restricted.ts`): real estate (housing special category), credit / financial
products / insurance, employment, politics and social issues, health and dental,
cosmetic and weight loss, before/after photos, alcohol, gambling, crypto and trading,
adult, firearms / tobacco / vaping / cannabis, MLM. Anything else is treated as an
ordinary local service and still needs admin approval. Admins and internal accounts keep
today's rules (housing allowed, credit / jobs / politics blocked).

**Nothing is charged to an invited customer yet** (see "Shared wallet, per-platform cost
split" below: the Meta spend sync and the cross-platform pause exist but ship LOG-ONLY).
Meta spend is still paid from the LLC's own card, so only invite a customer under a
written arrangement, and only ever 1 or 2 at first.

## Shared wallet, per-platform cost split (PR 2, 2026-12-20, migration 0060)

One customer wallet (and one Mercury card) pays for YouTube (Google) and Meta. There are
**no per-platform balances**: the split is only for cost tracking.

- `ledger_entries.platform` (`google` | `meta` | NULL). Existing Google spend and its
  restatement adjustments were backfilled to `google`; top-ups and fees stay NULL.
- `campaigns.meta_daily_budget_cents` (NULL = `daily_budget_cents`, so nothing changes
  until set), `meta_paused_for_funds_at`, `meta_low_balance_alerted_at`.
- Renderer job `render/metaSpendSync.ts` (hourly, `META_SPEND_SYNC_INTERVAL_MS`; no-op
  while Meta is off/unconfigured): `lib/metaAds/spendSync.ts` re-reads 7 days of Insights
  for CUSTOMER campaigns (never internal/admin owners) and writes only the difference per
  campaign-day, ref `meta:<campaignId>:<date>` (Google keeps `gads:`).
- `lib/wallet/enforce.ts`: one pause decision over the live daily budgets of BOTH
  platforms (same 2x rule as Google; Meta has no schedule spread so every live Meta ad takes part).

**Scope guard:** the job runs only with `META_ADS_MODE=allowlist` and only touches
customers an admin invited (`users.meta_ads_enabled`). Everyone else (and any other mode)
is skipped entirely: no Insights call, no ledger row, no log line, unchanged responses
(proved in `routes/metaPlatformSplit.test.ts`). Internal/admin owners are never debited.

Two independent switches, BOTH default **log-only** (any value except the literal `on`):

| Env (advault-renderer) | log-only (default) | on |
|---|---|---|
| `META_SPEND_DEBIT` | logs `LOG-ONLY: would debit Meta spend`, writes no ledger row | writes `platform='meta'` spend rows |
| `META_WALLET_ENFORCE` | logs `LOG-ONLY: would pause for funds across platforms`, pauses nothing | pauses Google and Meta entries |

**7-day log-only calibration:** run with both log-only for a week (Meta tab of the pool
account vs the pool Mercury card), compare the logged would-be debits and
`meta_ad_daily_metrics.spend_micros` with the card charges, then enable `META_SPEND_DEBIT`
for the first allowlisted customer.

**Do not set `META_WALLET_ENFORCE=on` yet.** The Google resume sweep
(`lib/billing/resume.ts`) and `GET /wallet` do not count Meta, and nothing resumes a Meta
campaign paused for funds, so it would flap or strand ads. There is also no card-freeze
backstop on Meta: a failed Meta pause only raises an ops alert. Those land with the
launch guard and customer UI PR.

Per-platform spend: `GET /billing/summary` -> `passThrough.byPlatform.{google,meta}`.

**Rollback.** Setting `META_ADS_MODE` back to `internal` / `off` hides the Meta routes
from invited customers at once but does **not** pause running ads (a bulk pause is a
later PR). Pause each invited customer's running ad first (campaign card, an admin
`POST /campaigns/:id/meta/pause`, or Ads Manager), then flip the mode. Removing someone
from the allowlist has the same limit.

## Future: customers (mostly NOT built)

The allowlist above is step one. The rest of the plan, still needed:

To offer this to ordinary customers the way YouTube ads work, still needed:
a prepaid-balance gate (a wallet debit / Meta spend reconciliation, since today spend is
3PandaLabs' own card); enabling a new `META_ADS_MODE` value and removing the internal-only
checks in `metaCallerDecision` and `categoryPolicy` (customers currently get nothing);
Meta **Business Verification** for the Business and each pool account, plus ad-account
spend limits; a special-category review (housing eligibility, and a decision on credit /
employment / social issues, which are blocked today); the privacy page, terms and the
admin approval workload (decide whether customers' ads still need a human approval);
and a customer-facing "rejected by Meta" support path.

## Turn it off

`META_ADS_MODE` is `off` (default), `admin`, `internal` or `allowlist`. To turn it off, set `META_ADS_MODE=off` (or remove it) and redeploy. Existing Meta campaigns
keep running at Meta: pause them from the campaign card first, or in Ads Manager.
