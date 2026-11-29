# AdVault — infrastructure runbooks

Nothing here runs automatically. Every step is a command you run or a button you
press, in this order:

| # | Runbook | What it stands up |
|---|---|---|
| 1 | [postgres-setup.md](postgres-setup.md) | `advault` database + `advault_app` role on the shared `3pandalabs-postgres` |
| 2 | [r2-setup.md](r2-setup.md) | `advault-assets` + `advault-backups` buckets, scoped API token, **CORS policy** |
| 3 | [coolify-setup.md](coolify-setup.md) | DNS, `advault-api` and `advault-renderer` applications, env vars, backups |
| 4 | [web-deploy.md](web-deploy.md) | `advault-web` Cloudflare Worker + custom domain |
| 5 | [google-ads-setup.md](google-ads-setup.md) | OAuth client + Cloud-project API access (the slow one — start it early) |
| 6 | [youtube-setup.md](youtube-setup.md) | The org YouTube channel + its credential — **without this no campaign can serve** |
| 7 | [launch-checklist.md](launch-checklist.md) | The org-wide five-surface sweep and the smoke test |

## Order matters in two places

**DNS before the first Coolify deploy.** The ACME challenge needs the hostname
to resolve or the certificate never issues.

**`main` must contain `api/` before you point Coolify at this repo.** Deploying
from an unmerged branch fails on a missing Dockerfile — ReceiptCash spent real
time on exactly this.

## Start the Google Ads paperwork first

Google Ads API access is granted per **Google Cloud project** and is gated on
**brand verification** of that project, which Google reviews and which is the
slow step. (Developer tokens were sunset on 9 Sep 2026 — the old "apply for
Basic access in the API Center" process no longer exists.) Everything else in
AdVault works without it — uploads, script generation, rendering, downloads —
so start brand verification on day one and build the rest while it sits in a
queue. See [google-ads-setup.md](google-ads-setup.md).

## The thing that silently stops every campaign working

A Google Ads video ad references a **YouTube video id**, never an MP4 URL. With
no YouTube credential on the renderer, every creative renders perfectly, the
upload queue fills, and **no campaign can ever serve** — and nothing in
`/health` or a green deploy disagrees. Do step 6 before you conclude the app
works. `counts.renderedNotOnYouTube` in `/metrics` is the number that tells the
truth.

## Moving AdVault to another server, region or cloud

Placement is config: the org runbook is knowledge_base
`infra/runbooks/move-app.md`, driven by `apps.advault` in `infra/regions.yaml`.
The code takes everything server-specific from env (`DATABASE_URL`, `R2_*`,
`WEB_ORIGIN`, `SITEVAULT_URL`, `MAILER_URL`, ...), uses no Temporal, and keeps
no files on disk: renderer scratch lives in `RENDER_WORK_DIR` / tmp and is
deleted after each job, every output goes to R2, and neither Coolify app has a
persistent volume. What does NOT follow the app by itself:

1. **`api-internal.advault` is DNS-only (grey), not proxied.** advault-web's
   server-side code (`INTERNAL_API_URL`) and SiteVault's Worker
   (`ADVAULT_API_URL`: shared logins, internal site calls) use it, because
   Cloudflare blocks same-account orange-to-orange fetches. At cutover change
   its A record to the new IP and **keep it grey**. The org runbook's step 9
   says "keep proxied"; for this record that would break SiteVault sign-in and
   every server-rendered AdVault page. The new box's firewall must admit
   Cloudflare's ranges on 443 (Worker subrequests arrive from them).
2. **Mercury API token IP allowlist** (`MERCURY_API_TOKEN`, managed billing):
   add the new server's IPv4 in Mercury before cutover, remove the old one
   after. Otherwise card creation, freeze and unfreeze fail.
3. **`GOOGLE_PLACES_API_KEY` is IP-restricted** in Google Cloud: add the new
   IPv4 before cutover, or "Find my business on Google" and the rating line
   stop.
4. **Backups**: the `advault` schedule belongs to the old server's Postgres.
   Recreate it on the new one with an in-region bucket (move-app step 6).
   `advault-backups` sits in ENAM today while the app is in the EU (flagged in
   regions.yaml), so it needs a new WEUR bucket even without a move.
5. **External callbacks are hostname-based and need no change**: Stripe
   `https://api.advault.3pandalabs.com/webhooks/stripe`, Meta
   `https://api.advault.3pandalabs.com/webhooks/whatsapp`, Google OAuth
   `https://advault.3pandalabs.com/oauth/{google,youtube}/callback`
   (built from `WEB_ORIGIN`).
6. Coolify memory limits are unset on both containers today. Set them on the
   new copies: the renderer runs ffmpeg and headless Chrome.
