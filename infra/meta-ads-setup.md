# Meta (Facebook + Instagram) ads setup

Ads for 3PandaLabs' own products (admins; with `META_ADS_MODE=internal` also our own `is_internal` accounts, on their own campaigns only; never customers). Code: `api/src/lib/metaAds`,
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

## Turn it off

`META_ADS_MODE` is `off` (default), `admin` or `internal`. To turn it off, set `META_ADS_MODE=off` (or remove it) and redeploy. Existing Meta campaigns
keep running at Meta: pause them from the campaign card first, or in Ads Manager.
