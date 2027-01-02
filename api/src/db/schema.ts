import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { BillingMode } from "../lib/billing/policy.js";
import type { AudienceFilters, TargetAddress } from "../lib/audience/policy.js";
import type { TargetCountry } from "../lib/audience/countries.js";
import type { AdSchedule } from "../lib/schedule/policy.js";
import type { Realty } from "../lib/realty/index.js";
import type { BeforeAfterPair } from "../lib/beforeAfter/policy.js";
import type { BadgeSelection } from "../lib/categories/badges.js";
import type { CategoryExtras } from "../lib/categories/extras.js";
import type { ComplianceReason } from "../lib/compliance/claimRules.js";

// Enum-ish columns are `text` + a CHECK constraint rather than pgEnum, matching
// the RentVault and RsvpVault schemas. Adding a value to a pgEnum needs its own
// migration and can't run inside a transaction with other DDL; a CHECK is a
// one-line ALTER.

// ---------------------------------------------------------------------------
// Identity — advertisers. One row per business owner who signs in.
// ---------------------------------------------------------------------------

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    // The person. `businessName` is what appears in generated ad copy.
    displayName: text("display_name"),
    businessName: text("business_name"),
    // Drives the AI script prompt's tone and the fallback template's phrasing —
    // a plumber's 15-second pre-roll reads nothing like a dentist's.
    businessCategory: text("business_category"),
    // E.164 ("+13323168453", 0048, lib/phone). The WhatsApp sender is matched
    // exactly on it (lib/offers userForPhone).
    phone: text("phone"),
    // "Message me on WhatsApp about my ads" (0048). NULL = never message them;
    // every WhatsApp send needs it (lib/whatsapp whatsAppRecipientAllowed).
    whatsappOptInAt: timestamp("whatsapp_opt_in_at", { withTimezone: true }),
    // "admin" sees the internal ops view; "advertiser" only ever sees own rows.
    role: text("role").notNull().default("advertiser"),

    // Market. Drives currency, plan and the Google Ads child account's own
    // currency — which is IMMUTABLE at Google once the account exists, so this
    // is effectively permanent from first provisioning.
    countryCode: text("country_code").notNull().default("US"),
    currencyCode: text("currency_code").notNull().default("USD"),
    // 'standard' charges a platform fee; 'at_cost' passes Google's cost through
    // at 0% margin. A real mode, not a coupon — see lib/pricing.
    marginMode: text("margin_mode").notNull().default("standard"),
    // India pilot (0059, lib/india): 'US' | 'IN'. Fixed at signup / admin
    // creation, never changed by IP. 'IN' = free pilot, billing_mode=customer,
    // AdVault charges nothing. Only ever 'IN' while INDIA_PILOT_MODE != off.
    region: text("region").notNull().default("US"),
    // Admin "Test as customer" (0027, lib/testMode): an admin with this on is
    // billed like a standard advertiser, at the $0.50 test price.
    testAsCustomer: boolean("test_as_customer").notNull().default(false),
    // Admin test customer (0030, routes/testCustomers.ts): the admin who owns
    // this account. Always test mode; launch is a dry run; cannot log in.
    // FK to users(id) lives in the migration (self-reference).
    testOwnerId: uuid("test_owner_id"),
    // Internal account (0032, POST /admin/internal-accounts): owned by
    // 3PandaLabs, advertising its own apps. A REAL full-price customer in
    // every flow; only kept out of revenue / traction numbers and tagged
    // ("INTERNAL · ", Stripe `internal=1`). `internalLabel` is the product.
    isInternal: boolean("is_internal").notNull().default(false),
    internalLabel: text("internal_label"),
    // Meta ads allowlist (0058): a customer an admin has invited to Meta ads.
    // Only counts while META_ADS_MODE=allowlist. Admin-managed, never self-serve.
    metaAdsEnabled: boolean("meta_ads_enabled").notNull().default(false),
    // Marked as test (0046, POST /admin/test-accounts): an ordinary account
    // that is really ours (Play reviewer demo login, our own QA). Left out of
    // real customers / revenue / traction only; changes NO login, price, gate
    // or launch (unlike testOwnerId).
    markedTest: boolean("marked_test").notNull().default(false),
    // The plan's included first month (0038, lib/planBilling): set when
    // it was used. NULL = this account's next plan starts with a free month.
    planFirstMonthUsedAt: timestamp("plan_first_month_used_at", { withTimezone: true }),
    // "Keep it running" ('monthly') or "Just this once" ('once', 0041): a
    // one-time customer has no plan and no recharge; the ad runs on its
    // budget until it runs out (lib/planBilling).
    planChoice: text("plan_choice").notNull().default("monthly"),

    // Set when the user deleted their account (lib/accountDeletion.ts). The row
    // is kept, anonymised, because the financial records point at it.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),

    // One 3PandaLabs account across AdVault and SiteVault (0025). This table is
    // the shared store: SiteVault creates its sign-ups here. `signupApp` is
    // where the account was created; the first-use stamps say which apps it
    // actually uses (NULL = never). See lib/sharedAccount and the
    // `account_app_usage` view for the one definition of the usage split.
    signupApp: text("signup_app").notNull().default("advault"),
    advaultFirstUsedAt: timestamp("advault_first_used_at", { withTimezone: true }),
    sitevaultFirstUsedAt: timestamp("sitevault_first_used_at", { withTimezone: true }),
    // The campaign whose ad brought this account (0045, lib/siteVisits): sent
    // by the web app with POST /auth/register when the visitor arrived with
    // utm_campaign=<id> in the last 30 days. FK (ON DELETE SET NULL) lives in
    // the migration, like test_owner_id (campaigns references users).
    signupCampaignId: uuid("signup_campaign_id"),
    // Google click id of the ad click that brought this account (0053,
    // lib/adsConversion). Cleared once the sign-up conversion is uploaded.
    // First-touch utm tags of the browser that signed up (0057, lib/funnel). No backfill.
    signupUtmSource: text("signup_utm_source"),
    signupUtmMedium: text("signup_utm_medium"),
    signupUtmCampaign: text("signup_utm_campaign"),
    signupGclid: text("signup_gclid"),
    signupGclidAt: timestamp("signup_gclid_at", { withTimezone: true }),
    // Outcome of the conversion report (0054): sent | rejected | failed.
    signupConversionStatus: text("signup_conversion_status"),
    signupConversionAt: timestamp("signup_conversion_at", { withTimezone: true }),
    // Referral program (0052, lib/referrals): the partner whose ?ref= link
    // brought this account, and when. Set ONCE at sign-up, never changed (a
    // trigger in 0052 refuses any later change). FK (ON DELETE SET NULL) lives
    // in the migration, like signup_campaign_id.
    referredByUserId: uuid("referred_by_user_id"),
    referredAt: timestamp("referred_at", { withTimezone: true }),

    // Ambassador referral (0061, lib/ambassador). Code set once at sign-up; the
    // device / network values are salted hashes only; activated_at = first ad launched.
    ambassadorCode: text("ambassador_code"),
    ambassadorTaggedAt: timestamp("ambassador_tagged_at", { withTimezone: true }),
    ambassadorFlag: boolean("ambassador_flag").notNull().default(false),
    ambassadorFlagReason: text("ambassador_flag_reason"),
    deviceHash: text("device_hash"),
    signupNetHash: text("signup_net_hash"),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    // Ambassador actions (0062): set once, never backfilled.
    firstVideoApprovedAt: timestamp("first_video_approved_at", { withTimezone: true }),
    secondPaymentAt: timestamp("second_payment_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("users_role_check", sql`${t.role} in ('advertiser','admin')`),
    check("users_signup_app_check", sql`${t.signupApp} in ('advault','sitevault')`),
    check("users_currency_check", sql`${t.currencyCode} in ('INR','USD')`),
    check("users_region_check", sql`${t.region} in ('US','IN')`),
    check("users_margin_mode_check", sql`${t.marginMode} in ('standard','at_cost')`),
  ],
);

// Revocable refresh tokens. Only the bcrypt hash is stored, so a DB leak alone
// doesn't yield usable tokens. Token format is `${sessionId}.${secret}` — see
// auth/jwt.ts for why the id is carried in the token.
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    refreshTokenHash: text("refresh_token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_sessions_user").on(t.userId)],
);

// Single-use password-reset tokens (0031). Only the bcrypt hash is stored; the
// token handed out is `${id}.${secret}`, 30-minute TTL, consumed once, deleted
// with the account (lib/accountDeletion.ts). Used by lib/passwordReset for
// AdVault's own reset and the SiteVault-proxied one (routes/sitevaultAuth.ts).
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_password_reset_tokens_user").on(t.userId)],
);

// ---------------------------------------------------------------------------
// Google Ads accounts. Two shapes live in this table, distinguished by
// `isManaged`:
//
//   isManaged = true  — a CHILD account AdVault created under the 3PandaLabs
//                       MCC via CustomerService.CreateCustomerClient. The
//                       advertiser never sees Google Ads. Billing sits on the
//                       MCC, which is why the wallet guard in lib/wallet exists
//                       at all: the org fronts this spend.
//   isManaged = false — the advertiser's OWN account, connected by OAuth. Zero
//                       org liability. Retained deliberately: some advertisers
//                       already run Google Ads and will not hand that over, and
//                       the code path is already built and tested.
//
// `refreshTokenCiphertext` is AES-256-GCM output from lib/crypto.ts, never a
// usable token — a database dump alone does not hand the reader an ad account.
// It is NULL for managed accounts, which need no per-user grant: the MCC's own
// credentials reach them.
// ---------------------------------------------------------------------------

export const adAccounts = pgTable(
  "ad_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Only 'google_ads' today. Present so a second network (Meta, TikTok)
    // doesn't need a table rename.
    provider: text("provider").notNull().default("google_ads"),

    // The advertiser's own Google Ads customer id, digits only, no dashes —
    // dashes are display formatting and the API rejects them. NULL only while a
    // platform account waits for an operator to create it in Google Ads
    // (provision_status = 'pending'; see provisionRef).
    customerId: text("customer_id"),
    descriptiveName: text("descriptive_name"),
    currencyCode: text("currency_code"),
    timeZone: text("time_zone"),
    // Set when the customer is reached through a Manager (MCC) account, which
    // is the normal shape for an agency-style tool. Sent as login-customer-id.
    loginCustomerId: text("login_customer_id"),
    // Google refuses mutate operations against a test account with a
    // production developer token and vice versa; knowing which this is turns a
    // confusing API error into a clear one at launch time.
    isTestAccount: text("is_test_account").notNull().default("unknown"),

    // Null for managed (MCC child) accounts — see the note above.
    refreshTokenCiphertext: text("refresh_token_ciphertext"),
    scope: text("scope"),

    // --- MCC-managed accounts -----------------------------------------------
    isManaged: boolean("is_managed").notNull().default(false),
    // The MCC this child hangs off. Recorded per-row rather than read from env
    // at query time, so a future MCC migration doesn't silently reinterpret
    // historical rows.
    managerCustomerId: text("manager_customer_id"),
    // pending -> active | failed. Provisioning is an API round trip that can
    // fail (quota, unapproved developer token, currency mismatch), and the
    // advertiser must see why rather than an empty dashboard.
    provisionStatus: text("provision_status"),
    provisionError: text("provision_error"),
    provisionedAt: timestamp("provisioned_at", { withTimezone: true }),
    // Short code ("AV-7K2Q") an operator puts in the account's name when
    // Google won't let the MCC create accounts itself; the renderer sweep
    // matches linked MCC children on it.
    provisionRef: text("provision_ref"),

    // --- Who pays Google ----------------------------------------------------
    // Orthogonal to isManaged, which only says whether *we* provisioned the
    // account under our MCC. This says whose card Google charges:
    //
    //   'platform' — our MCC payments account backs the child. We front the
    //                spend and recover it from the prepaid wallet. Only legal
    //                when isManaged, and it is the only mode spendSync touches.
    //   'customer' — the advertiser's own payment profile. We carry no float
    //                and no chargeback exposure on ad spend.
    //
    // A brought-your-own-account connection (isManaged = false) is always
    // 'customer' by construction — we could not bill it if we wanted to.
    billingMode: text("billing_mode").$type<BillingMode>().notNull().default("customer"),

    // Managed accounts only. The Ads API has no method that adds a payment
    // instrument, so someone has to enter a card in Google's own UI. Until this
    // reaches 'active' the account cannot spend, so launch must refuse rather
    // than create a campaign that will never serve.
    //
    //   'customer': the advertiser accepts an invitation and adds their card.
    //               null -> pending -> invited -> active  (or -> failed)
    //   'platform': a 3PandaLabs operator adds the customer's Mercury card.
    //               pending -> active. null = billing attached automatically
    //               (only possible once the MCC has monthly invoicing).
    billingLinkStatus: text("billing_link_status").$type<
      "pending" | "invited" | "active" | "failed"
    >(),
    billingInvitationResourceName: text("billing_invitation_resource_name"),
    billingInvitedAt: timestamp("billing_invited_at", { withTimezone: true }),
    billingConfirmedAt: timestamp("billing_confirmed_at", { withTimezone: true }),
    billingCheckedAt: timestamp("billing_checked_at", { withTimezone: true }),
    // Which MCC payments account was attached in 'platform' mode. Recorded for
    // the same reason as managerCustomerId: a future billing migration must not
    // silently reinterpret historical rows.
    billingPaymentsAccountId: text("billing_payments_account_id"),

    // --- The customer's Mercury virtual card (platform billing) -------------
    // One USD debit card per platform-billed account. Mercury's API never
    // returns the full card number, so an operator copies it from the Mercury
    // app into Google Ads; the last four is what the alert names.
    mercuryCardId: text("mercury_card_id"),
    mercuryCardLastFour: text("mercury_card_last_four"),
    // Mercury's own status: active | frozen | cancelled | ...
    mercuryCardStatus: text("mercury_card_status"),
    mercuryCardLimitCents: integer("mercury_card_limit_cents"),
    // When the operator was told this account needs its card, and how many
    // reminders have gone out since.
    opsNotifiedAt: timestamp("ops_notified_at", { withTimezone: true }),
    opsReminderCount: integer("ops_reminder_count").notNull().default(0),
    // When the customer was emailed "Your ad account is ready" (migration
    // 0049, lib/customerEmails). Claimed atomically, so at most one per account.
    readyEmailedAt: timestamp("ready_emailed_at", { withTimezone: true }),

    // 'active' | 'revoked' — set to 'revoked' when Google answers
    // invalid_grant, so the dashboard can prompt a reconnect instead of
    // failing every launch with the same opaque error.
    status: text("status").notNull().default("active"),
    lastRefreshedAt: timestamp("last_refreshed_at", { withTimezone: true }),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ad_accounts_user").on(t.userId),
    // One row per (user, provider, customer). Reconnecting the same account
    // updates the ciphertext rather than accumulating stale tokens — each of
    // which would otherwise remain independently usable.
    uniqueIndex("uq_ad_accounts_user_provider_customer").on(t.userId, t.provider, t.customerId),
    check("ad_accounts_provider_check", sql`${t.provider} in ('google_ads')`),
    check("ad_accounts_status_check", sql`${t.status} in ('active','revoked')`),
    check(
      "ad_accounts_provision_status_check",
      sql`${t.provisionStatus} is null or ${t.provisionStatus} in ('pending','active','failed')`,
    ),
    // The invariant that keeps the two shapes from blurring: an unmanaged
    // account is useless without its OAuth grant, and a managed one must never
    // pretend to have a per-user token it does not have.
    check(
      "ad_accounts_managed_token_check",
      sql`(${t.isManaged} = true and ${t.refreshTokenCiphertext} is null)
          or (${t.isManaged} = false and ${t.refreshTokenCiphertext} is not null)`,
    ),
    check("ad_accounts_billing_mode_check", sql`${t.billingMode} in ('platform','customer')`),
    // We can only put our own payments account behind an account we provisioned.
    // Without this an operator could flip a brought-your-own connection to
    // 'platform' and the wallet would start absorbing someone else's spend.
    check(
      "ad_accounts_platform_billing_managed_check",
      sql`${t.billingMode} = 'customer' or ${t.isManaged} = true`,
    ),
    check(
      "ad_accounts_billing_link_status_check",
      sql`${t.billingLinkStatus} is null
          or ${t.billingLinkStatus} in ('pending','invited','active','failed')`,
    ),
    // Only managed accounts have a billing handshake. BYO accounts must leave
    // it null so the launch guard reads it as "not applicable", not "not done".
    check(
      "ad_accounts_billing_link_applicability_check",
      sql`${t.billingLinkStatus} is null or ${t.isManaged} = true`,
    ),
    check("ad_accounts_test_check", sql`${t.isTestAccount} in ('yes','no','unknown')`),
    // Digits only. A customer id with dashes reaches Google as a 400 that reads
    // like an auth failure.
    check(
      "ad_accounts_customer_id_check",
      sql`${t.customerId} ~ '^[0-9]{5,20}$' or (${t.customerId} is null and ${t.provisionStatus} = 'pending')`,
    ),
    uniqueIndex("uq_ad_accounts_provision_ref")
      .on(t.provisionRef)
      .where(sql`${t.provisionRef} is not null`),
  ],
);

// ---------------------------------------------------------------------------
// Money.
//
// Under the MCC model the org's payment method backs every child account, so
// 3PandaLabs pays Google FIRST and recovers from the advertiser afterwards.
// These three tables are what bounds that exposure: an advertiser must hold a
// positive prepaid balance for a campaign to be live, and the nightly spend
// sync pauses campaigns at Google the moment it hits zero. Worst case the org
// is out roughly one day of that advertiser's daily budget — not a month of
// uncapped spend.
//
// Every amount is an INTEGER in the currency's minor unit. Never a float.
// ---------------------------------------------------------------------------

export const wallets = pgTable(
  "wallets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" })
      .unique(),
    // Denormalised running total. The ledger is the source of truth; this is
    // the value the launch guard reads on every request, and recomputing it
    // from the ledger each time would put an aggregate on the hot path.
    // lib/wallet/index.ts is the ONLY thing allowed to write it, always in the
    // same transaction as the ledger row.
    balanceMinor: integer("balance_minor").notNull().default(0),
    currencyCode: text("currency_code").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("wallets_currency_check", sql`${t.currencyCode} in ('INR','USD')`),
    // A negative balance means the org is out of pocket beyond what it agreed
    // to float. It should be impossible; the constraint is here so that if a
    // bug ever makes it possible, the write fails loudly instead of quietly
    // financing someone's ad spend.
    check("wallets_balance_non_negative", sql`${t.balanceMinor} >= 0`),
  ],
);

// Append-only. Nothing updates or deletes a ledger row — a correction is a new
// row of type 'adjustment'. This is what makes the balance auditable and what
// lets a disputed charge be reconstructed months later.
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    walletId: uuid("wallet_id")
      .notNull()
      .references(() => wallets.id, { onDelete: "cascade" }),
    // topup      — advertiser paid us (credit, positive)
    // spend      — Google charged the child account (debit, negative)
    // fee        — AdVault creation/platform fee (debit, negative)
    // refund     — money returned (debit, negative)
    // adjustment — manual correction, either sign
    type: text("type").notNull(),
    // Signed: positive credits the wallet, negative debits it. Storing the sign
    // rather than a separate direction column means summing the column IS the
    // balance, with no case statement to get wrong.
    amountMinor: integer("amount_minor").notNull(),
    currencyCode: text("currency_code").notNull(),
    description: text("description"),
    // Which campaign a spend/fee relates to, when it relates to one.
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    // Provider reference (Razorpay payment id, Stripe payment intent) or, for
    // spend rows, the Google date-segment key. Unique per wallet so a retried
    // webhook or a re-run spend sync cannot double-credit or double-debit.
    externalRef: text("external_ref"),
    // Which ad platform a spend row belongs to ('google' | 'meta'; migration
    // 0060). NULL for topup/fee/refund/manual adjustments. Soft split only:
    // the wallet stays ONE balance.
    platform: text("platform"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_ledger_wallet").on(t.walletId, t.createdAt),
    uniqueIndex("uq_ledger_wallet_ref")
      .on(t.walletId, t.externalRef)
      .where(sql`external_ref is not null`),
    check("ledger_platform_check", sql`${t.platform} is null or ${t.platform} in ('google','meta')`),
    check(
      "ledger_type_check",
      sql`${t.type} in ('topup','spend','fee','refund','adjustment')`,
    ),
    check("ledger_currency_check", sql`${t.currencyCode} in ('INR','USD')`),
    // Sign must match intent, so a mis-signed spend can never credit a wallet.
    check(
      "ledger_sign_check",
      sql`(${t.type} = 'topup' and ${t.amountMinor} > 0)
          or (${t.type} in ('spend','fee','refund') and ${t.amountMinor} < 0)
          or (${t.type} = 'adjustment' and ${t.amountMinor} <> 0)`,
    ),
  ],
);

// Checkout attempts. Written before the advertiser is sent to the provider, so
// an abandoned checkout is visible rather than invisible, and a webhook that
// arrives for an unknown reference is a red flag rather than a silent credit.
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    // Provider's own id. Unique per provider — this is the idempotency key that
    // stops a replayed webhook crediting a wallet twice.
    providerRef: text("provider_ref"),
    amountMinor: integer("amount_minor").notNull(),
    currencyCode: text("currency_code").notNull(),
    // topup | creation_fee | subscription
    purpose: text("purpose").notNull(),
    // created -> paid | failed | cancelled
    status: text("status").notNull().default("created"),
    // Provider payload as received, for dispute reconstruction. Never trusted
    // as a source of truth — the signature check in lib/payments decides.
    providerPayload: jsonb("provider_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_payments_user").on(t.userId, t.createdAt),
    uniqueIndex("uq_payments_provider_ref")
      .on(t.provider, t.providerRef)
      .where(sql`provider_ref is not null`),
    check("payments_provider_check", sql`${t.provider} in ('razorpay','stripe','manual')`),
    check("payments_currency_check", sql`${t.currencyCode} in ('INR','USD')`),
    check("payments_purpose_check", sql`${t.purpose} in ('topup','creation_fee','subscription')`),
    check("payments_status_check", sql`${t.status} in ('created','paid','failed','cancelled')`),
    check("payments_amount_check", sql`${t.amountMinor} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Source material — the storefront photos and logos an advertiser uploads.
// Objects live in R2; this table is the metadata and the ownership record.
// ---------------------------------------------------------------------------

export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // 'photo' (storefront, team, work-in-progress) or 'logo'. The renderer
    // treats them differently: photos are Ken-Burns backdrops, a logo is
    // composited onto the end card without cropping.
    kind: text("kind").notNull().default("photo"),
    r2Key: text("r2_key").notNull().unique(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes"),
    originalFilename: text("original_filename"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_assets_user").on(t.userId),
    check("assets_kind_check", sql`${t.kind} in ('photo','logo')`),
  ],
);

// ---------------------------------------------------------------------------
// Campaigns — one row per geotargeted ad campaign.
//
// Money is stored in minor units as an integer. A float daily budget would
// accumulate representation error into something that is charged to a real
// card, and Google's own API takes micros for exactly this reason.
// ---------------------------------------------------------------------------

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Nullable: a campaign is drafted, scripted and rendered before an ad
    // account is ever connected. Requiring it up front would put the OAuth
    // consent screen in front of a user who hasn't seen the product yet.
    adAccountId: uuid("ad_account_id").references(() => adAccounts.id, { onDelete: "set null" }),

    name: text("name").notNull(),
    businessName: text("business_name").notNull(),
    businessCategory: text("business_category").notNull(),
    // What the ad asks the viewer to do, and where it sends them.
    callToAction: text("call_to_action").notNull().default("Call now"),
    // Optional since 2026-11-15 (0021): ads can be made without a website;
    // launch requires one (landing_url_required).
    landingUrl: text("landing_url"),
    // Encrypted SiteVault edit link when AdVault made the website (0022).
    sitevaultEditEnc: text("sitevault_edit_enc"),
    // A made but unpaid SiteVault site (0024, $10 website fee). It becomes
    // landing_url once the fee is paid and SiteVault has published it.
    sitevaultPendingUrl: text("sitevault_pending_url"),
    // "Find my business on Google" (0051, lib/places): ONLY the place_id is
    // kept (Google allows caching it); other Places fields are re-fetched.
    googlePlaceId: text("google_place_id"),
    // "Show my Google rating in the ad": the renderer fetches it fresh.
    showGoogleRating: boolean("show_google_rating").notNull().default(false),
    // The ad video goes on the SiteVault site at launch, not when the site is
    // made (0026, lib/siteVideo). Wanted = launch asked for it.
    siteVideoWanted: boolean("site_video_wanted").notNull().default(false),
    siteVideoPushedAt: timestamp("site_video_pushed_at", { withTimezone: true }),
    siteVideoAttempts: integer("site_video_attempts").notNull().default(0),
    siteVideoError: text("site_video_error"),
    // "Show your work: before & after" (0029, lib/beforeAfter): up to two
    // pairs of the advertiser's own photos of one job, and who ticked "These
    // are real photos of our own work" and when. NULL = none.
    beforeAfter: jsonb("before_after").$type<BeforeAfterPair[]>(),
    beforeAfterAttestedAt: timestamp("before_after_attested_at", { withTimezone: true }),
    beforeAfterAttestedBy: uuid("before_after_attested_by"),
    // Trust badges the owner ticked (0039, lib/categories/badges.ts) and who
    // attested "These are true for my business today" and when. NULL = none.
    badges: jsonb("badges").$type<BadgeSelection>(),
    badgesAttestedAt: timestamp("badges_attested_at", { withTimezone: true }),
    badgesAttestedBy: uuid("badges_attested_by"),
    // Per-category extras (0040, lib/categories/extras.ts): featured dish +
    // order link, makes serviced, existing-customer ZIPs. NULL = none.
    categoryExtras: jsonb("category_extras").$type<CategoryExtras>(),
    // Free-text context fed to the script generator ("family-run since 1998,
    // same-day emergency callouts"). Not shown to viewers directly.
    offerDetails: text("offer_details"),

    // Geotargeting. text[] rather than a join table: this is a short,
    // hand-entered list that is always read whole, never joined or aggregated.
    targetZipCodes: text("target_zip_codes").array().notNull(),
    // Whole countries (ISO codes) instead of ZIP/PIN codes, for a YouTube
    // channel rather than a shop (migration 0064, lib/audience/countries.ts).
    // NULL = the campaign targets codes or an address.
    targetCountries: text("target_countries").array().$type<TargetCountry[]>(),
    radiusMiles: integer("radius_miles").notNull().default(10),
    // Real-estate (US housing) campaigns only: the listing address a radius is
    // drawn around, because housing ads may not target ZIP codes (Google
    // policy; lib/audience/policy.ts). For those rows targetZipCodes is empty.
    targetAddress: jsonb("target_address").$type<TargetAddress>(),
    // Real estate only: listing or agent ad, and the listing facts
    // (lib/realty, migration 0016). NULL for every other category.
    realty: jsonb("realty").$type<Realty>(),
    // Optional "Who should see it" filters (age, gender, parental status,
    // household income, language). NULL = everyone, the default. Shape and
    // the housing restrictions: lib/audience/policy.ts.
    audienceFilters: jsonb("audience_filters").$type<AudienceFilters>(),
    // Days + one hour window the ad may show (migration 0037,
    // lib/schedule/policy.ts). NULL = every day, all day.
    adSchedule: jsonb("ad_schedule").$type<AdSchedule>(),
    // 'spread' = AdVault spreads the ad budget over the month by picking the
    // days (migration 0042, lib/schedule/spread.ts); 'custom' = the owner's.
    scheduleMode: text("schedule_mode").$type<"spread" | "custom">().notNull().default("spread"),

    dailyBudgetCents: integer("daily_budget_cents").notNull(),
    currencyCode: text("currency_code").notNull().default("USD"),
    // How long the ad runs (migration 0033): 7 or 14 days, NULL = always on.
    // Launch turns it into endsOn and sends Google Campaign.end_date_time so
    // Google stops the campaign by itself (runDays helpers in lib/pricing).
    runDays: integer("run_days"),
    // India pilot (0059, lib/india/voice): 'en-IN' | 'hi' | 'te'; NULL = existing
    // English path. voiceStatus = the stub's record; no audio is generated.
    voiceLanguage: text("voice_language"),
    voiceStatus: text("voice_status"),
    // Last serving day (YYYY-MM-DD), set at launch from runDays. NULL = no end.
    endsOn: date("ends_on", { mode: "string" }),

    // draft     — being built in the wizard
    // rendering — creatives queued or encoding
    // ready     — creatives rendered, not yet launched
    // live      — pushed to Google Ads and serving
    // paused    — paused at Google
    // failed    — launch rejected; see launchError
    status: text("status").notNull().default("draft"),

    // Populated only by POST /campaigns/:id/launch — the single place in this
    // codebase that spends money. Resource names are Google's own identifiers
    // ("customers/123/campaigns/456").
    googleCampaignResourceName: text("google_campaign_resource_name"),
    googleBudgetResourceName: text("google_budget_resource_name"),
    // The ad group the video ads hang off. One per campaign: a target-frequency
    // video campaign supports exactly one ad group, so there is no reason to
    // model this as its own table.
    googleAdGroupResourceName: text("google_ad_group_resource_name"),
    // The Audience carrying the demographic filters (migration 0036), set at
    // launch and by PUT /campaigns/:id/targeting. NULL = no Audience, or a
    // campaign launched before the column existed.
    googleAudienceResourceName: text("google_audience_resource_name"),
    launchError: text("launch_error"),

    // Meta (Facebook + Instagram) ads, ADMIN-ONLY for internal products
    // (migration 0055, lib/metaAds). Created PAUSED; "Go live" is a separate
    // explicit admin action. Spend is internal: never billed to a wallet.
    // metaStatus: drafting | paused | live | failed. NULL = never on Meta.
    metaCampaignId: text("meta_campaign_id"),
    metaAdSetId: text("meta_ad_set_id"),
    metaAdCreativeId: text("meta_ad_creative_id"),
    metaAdId: text("meta_ad_id"),
    metaStatus: text("meta_status"),
    metaError: text("meta_error"),
    metaDraftedAt: timestamp("meta_drafted_at", { withTimezone: true }),
    metaLaunchedAt: timestamp("meta_launched_at", { withTimezone: true }),
    // Managed Meta flow (migration 0056). Pool account the Meta objects live in
    // (NULL = the env account), the internal-account approval step
    // (NULL | pending_approval | approved | rejected) and Meta's own verdict on the ad.
    metaAdAccountId: text("meta_ad_account_id"),
    // Money lock for our own ads (migration 0065, lib/spendApproval): the exact
    // total an admin approved, and the total Google was given at launch.
    spendApprovalStatus: text("spend_approval_status"),
    spendApprovalTotalMinor: integer("spend_approval_total_minor"),
    spendApprovalRunDays: integer("spend_approval_run_days"),
    spendApprovalReason: text("spend_approval_reason"),
    spendApprovalRequestedAt: timestamp("spend_approval_requested_at", { withTimezone: true }),
    spendApprovalReviewedBy: uuid("spend_approval_reviewed_by"),
    spendApprovalReviewedAt: timestamp("spend_approval_reviewed_at", { withTimezone: true }),
    spendCapMinor: integer("spend_cap_minor"),
    metaApprovalStatus: text("meta_approval_status"),
    metaApprovalReason: text("meta_approval_reason"),
    metaApprovalRequestedAt: timestamp("meta_approval_requested_at", { withTimezone: true }),
    metaApprovalReviewedBy: uuid("meta_approval_reviewed_by"),
    metaApprovalReviewedAt: timestamp("meta_approval_reviewed_at", { withTimezone: true }),
    metaEffectiveStatus: text("meta_effective_status"),
    metaReviewFeedback: text("meta_review_feedback"),
    metaStatusCheckedAt: timestamp("meta_status_checked_at", { withTimezone: true }),
    // Meta's own daily budget (migration 0060). NULL = daily_budget_cents. Google
    // keeps daily_budget_cents; the wallet funds the SUM of both.
    metaDailyBudgetCents: integer("meta_daily_budget_cents"),
    // Meta's paused-for-funds / low-balance episode state (a campaign can run on
    // both platforms, so the Google columns are not shared).
    metaPausedForFundsAt: timestamp("meta_paused_for_funds_at", { withTimezone: true }),
    metaLowBalanceAlertedAt: timestamp("meta_low_balance_alerted_at", { withTimezone: true }),
    launchedAt: timestamp("launched_at", { withTimezone: true }),

    // Google's own policy review of the campaign's single ad, copied by the
    // renderer's hourly report sweep (render/adMetricsSync.ts, read-only).
    // Raw Google enum names (ad_group_ad.policy_summary.approval_status /
    // review_status); lib/adMetrics/policy.ts turns them into a label.
    googleAdApprovalStatus: text("google_ad_approval_status"),
    googleAdReviewStatus: text("google_ad_review_status"),
    googleAdPolicyTopics: text("google_ad_policy_topics").array().notNull().default(sql`'{}'::text[]`),
    googleAdPolicyCheckedAt: timestamp("google_ad_policy_checked_at", { withTimezone: true }),

    // Which Google customer this ran in. Denormalised from ad_accounts because
    // ad_accounts.id is ON DELETE SET NULL — a disconnected account must not
    // erase the record of where a live campaign's money went.
    googleCustomerId: text("google_customer_id"),

    // Spend recovered from Google by the nightly sync, in minor units. Drives
    // the wallet debit and the auto-pause. `lastSpendSyncedDate` is the last
    // Google *report date* consumed, not a timestamp — Google reports by day in
    // the account's timezone, and keying on a date is what makes the sync
    // idempotent when it re-runs.
    spendMinorToDate: integer("spend_minor_to_date").notNull().default(0),
    lastSpendSyncedDate: text("last_spend_synced_date"),
    // Set when the wallet ran dry and the sync paused it at Google, so the
    // dashboard can say why rather than showing an unexplained pause.
    pausedForFundsAt: timestamp("paused_for_funds_at", { withTimezone: true }),
    // Set when the spend sync alerted the operator that this campaign's
    // wallet is running low; cleared once it is healthy again, so each
    // low-balance episode alerts once (migration 0034, lib/wallet/runway.ts).
    lowBalanceAlertedAt: timestamp("low_balance_alerted_at", { withTimezone: true }),

    // When this month's offer stops being true.
    //
    // Local ads are OFFER ads — "30% off till Sunday", not "we exist". An offer
    // campaign still serving after its deadline is worse than no ad at all: it
    // burns budget and sends people to a shop that will turn them away. Nothing
    // in Google pauses on our behalf, so the sweep in render/offerCycles.ts
    // does, and `offerExpiredAt` records that it happened rather than leaving
    // another unexplained pause.
    offerExpiresAt: timestamp("offer_expires_at", { withTimezone: true }),
    offerExpiredAt: timestamp("offer_expired_at", { withTimezone: true }),

    // "Change my offer" (migration 0047, lib/offerSwap). The ad the campaign
    // returns to when an offer ends (paused while an offer runs, never
    // removed), and which offer change is serving now (NULL = the base / the
    // launched ad). Offer CHANGES never set offerExpiresAt above: that column
    // pauses the campaign (offer/managed lines); a change returns to the base.
    baseAdResourceName: text("base_ad_resource_name"),
    liveOfferChangeId: uuid("live_offer_change_id"),

    // Client attestation & compliance (migration 0043, lib/compliance).
    // public_id: the unguessable id in the public "Report this ad" link
    // (/report?ad=<publicId>); never the internal uuid.
    publicId: text("public_id")
      .notNull()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    // ok | needs_review (a REVIEW phrase from lib/compliance/claimRules: the
    // ad can be made, launch refuses) | taken_down (an admin removed it:
    // nothing may make, launch or resume it). NOT campaigns.status, which
    // billing and the syncs depend on.
    complianceStatus: text("compliance_status")
      .$type<"ok" | "needs_review" | "taken_down">()
      .notNull()
      .default("ok"),
    // The flagged phrases [{id, phrase, reason, field, approved}].
    complianceReasons: jsonb("compliance_reasons").$type<ComplianceReason[]>(),
    complianceReviewedBy: uuid("compliance_reviewed_by"),
    complianceReviewedAt: timestamp("compliance_reviewed_at", { withTimezone: true }),
    takenDownAt: timestamp("taken_down_at", { withTimezone: true }),
    takenDownBy: uuid("taken_down_by"),
    takenDownReason: text("taken_down_reason"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_campaigns_user").on(t.userId),
    uniqueIndex("uq_campaigns_public_id").on(t.publicId),
    check("campaigns_compliance_status_check", sql`${t.complianceStatus} in ('ok','needs_review','taken_down')`),
    index("idx_campaigns_status").on(t.status),
    check(
      "campaigns_status_check",
      sql`${t.status} in ('draft','rendering','ready','live','paused','failed')`,
    ),
    // A zero or negative daily budget would be accepted by this API and
    // rejected by Google with a much less obvious message.
    check("campaigns_budget_check", sql`${t.dailyBudgetCents} > 0`),
    check("campaigns_meta_budget_check", sql`${t.metaDailyBudgetCents} is null or ${t.metaDailyBudgetCents} > 0`),
    // Google's radius targeting tops out well above this; the cap is a product
    // decision — past ~50 miles it stops being hyper-local advertising and
    // starts being an expensive way to reach people who will never visit.
    check("campaigns_radius_check", sql`${t.radiusMiles} between 1 and 50`),
    // An empty target list would silently become a nationwide campaign at
    // Google, which is the single most expensive way for this app to be wrong.
    // Real-estate campaigns (0012) have no ZIPs and a target_address instead.
    // coalesce() because array_length('{}') is NULL, which a CHECK lets through.
    check(
      "campaigns_zips_check",
      sql`coalesce(array_length(${t.targetZipCodes}, 1), 0) <= 50 and coalesce(array_length(${t.targetCountries}, 1), 0) <= 5 and (coalesce(array_length(${t.targetZipCodes}, 1), 0) >= 1 or ${t.targetAddress} is not null or coalesce(array_length(${t.targetCountries}, 1), 0) >= 1)`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Creatives — one rendered video per aspect ratio.
//
// 16:9 is the YouTube in-stream/pre-roll slot; 9:16 is Shorts. They are
// separate rows rather than one row with two keys because they render, fail
// and get replaced independently.
// ---------------------------------------------------------------------------

export const creatives = pgTable(
  "creatives",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),

    aspectRatio: text("aspect_ratio").notNull(),

    // The generated script: { hook, body, cta, durationSeconds, scenes[] }.
    // jsonb rather than columns — it is written whole by the generator, read
    // whole by the renderer, and its shape will change more than once.
    script: jsonb("script"),
    // Whether the script came from the model or the deterministic fallback.
    // Worth knowing when the copy reads oddly: 'ai' | 'fallback'.
    scriptSource: text("script_source"),

    // Ordered R2 keys of the source assets this creative was built from,
    // snapshotted at generation time so deleting an asset later doesn't make an
    // already-rendered creative unexplainable.
    sourceAssetKeys: text("source_asset_keys").array().notNull().default(sql`'{}'::text[]`),
    // Which make of this campaign's ad: 1 = the first, 2 = after one redo...
    // Shown as "Version N" so a redo is visibly a new version (migration 0028).
    version: integer("version").notNull().default(1),

    // queued -> rendering -> ready | failed
    renderStatus: text("render_status").notNull().default("queued"),
    renderError: text("render_error"),
    // What the last render used (migration 0017): { engine, motionClips,
    // motionReused, motionProvider, voice, at }. Written by render/worker.ts.
    renderInfo: jsonb("render_info").$type<Record<string, unknown>>(),
    // The exact input the script writer got (migration 0043): business fields,
    // offer, confirmedFacts, photo keys, prompt version. Never presigned URLs.
    generationInputs: jsonb("generation_inputs").$type<Record<string, unknown>>(),

    videoKey: text("video_key"),
    thumbnailKey: text("thumbnail_key"),
    durationSeconds: integer("duration_seconds"),
    sizeBytes: integer("size_bytes"),

    // --- optional enrichment, each degrading to the still-image pipeline -----
    // R2 keys of AI-generated image-to-video clips, one per scene, index-aligned
    // with script.scenes. Empty when no motion provider is configured — the
    // renderer then falls back to the Ken Burns pan on the still, which is the
    // behaviour that shipped and works.
    motionClipKeys: text("motion_clip_keys").array().notNull().default(sql`'{}'::text[]`),
    // 'kling' | 'luma' | 'none'
    motionSource: text("motion_source").notNull().default("none"),
    // R2 key of the generated voiceover track. Null means a silent cut.
    voiceoverKey: text("voiceover_key"),
    // 'edge-tts' | 'elevenlabs' | 'none'
    voiceSource: text("voice_source").notNull().default("none"),

    // 'standard' — the subscription pipeline: the advertiser's photos, animated.
    // 'cinematic' — the paid add-on: text-to-video footage the model invented,
    //   closing on the advertiser's real photo. A different render path, a
    //   different cost per unit, and a different failure policy (a cinematic
    //   render that fails is a refund, not a downgraded ad), so the renderer has
    //   to be able to tell them apart before it starts.
    // 'upload' — a finished MP4 an admin uploaded (routes/uploads.ts). Never
    //   rendered: it is inserted ready and goes straight to the YouTube queue,
    //   so the edit and re-render routes refuse it.
    kind: text("kind").notNull().default("standard"),
    // The order that paid for this creative. Null for everything the
    // subscription produces.
    //
    // Declared without .references() on purpose: `purchases` is defined further
    // down this file, and a forward reference here would be evaluated before
    // that table exists. The foreign key is real — 0004 adds it in SQL — this
    // is only how it is spelled in the TypeScript.
    purchaseId: uuid("purchase_id"),
    // The offer change this re-cut belongs to (migration 0047, lib/offerSwap).
    // FK in SQL (offer_changes is defined further down this file). NULL for
    // every ordinary ad.
    offerChangeId: uuid("offer_change_id"),

    // Set once uploaded to YouTube. Google Ads video ads reference a YouTube
    // video id, not an arbitrary MP4 URL — see infra/google-ads-setup.md.
    //
    // This is the hard prerequisite for a servable ad: a campaign can be
    // created, budgeted and geotargeted without it, and will never show
    // anything. routes/launch.ts refuses to launch without one.
    youtubeVideoId: text("youtube_video_id"),
    // The same MP4 uploaded to the Meta ad account (0055, lib/metaAds).
    metaVideoId: text("meta_video_id"),

    // pending -> uploading -> done | failed. Mirrors renderStatus rather than
    // being folded into it: an ad whose render succeeded and whose upload
    // failed is a completely different thing to show the advertiser than one
    // that never encoded, and conflating them was how the "launched but can
    // never serve" shell campaign became invisible in the first place.
    youtubeUploadStatus: text("youtube_upload_status").notNull().default("pending"),
    youtubeUploadError: text("youtube_upload_error"),

    // Which channel the video actually landed on: 'org' for the 3PandaLabs
    // channel, 'advertiser' for the advertiser's own connected channel. Worth
    // recording per creative, not just per user — an advertiser who connects
    // their channel later has older ads sitting on the org one, and a takedown
    // or channel strike has to be traceable to the right place.
    // Typed inline rather than imported from lib/youtube: that module reads
    // this schema, so importing its type back here would be a cycle. The CHECK
    // constraint below is the real enforcement either way.
    // 'external' (0064): the creator's own video, used by link. We did not
    // upload it and never change it on YouTube.
    youtubeChannelSource: text("youtube_channel_source").$type<"org" | "advertiser" | "external">(),

    // The ad resource name at Google, once this creative is attached to the
    // campaign's ad group. Null means rendered and uploaded but not serving.
    googleAdResourceName: text("google_ad_resource_name"),
    // "Your ad is ready" email (migration 0049, lib/customerEmails). Set only on
    // the FIRST creative of a make (campaign + kind + version + purchase), the
    // group's anchor, when the email is claimed: one email per make, not per
    // format. NULL on every other creative.
    readyEmailedAt: timestamp("ready_emailed_at", { withTimezone: true }),

    // Human review of customer-uploaded videos (lib/uploads/review.ts).
    // NULL for everything AdVault generated — those never need review.
    // pending_review -> approved | rejected. An unapproved upload is never
    // published to YouTube and blocks launch (video_pending_review).
    reviewStatus: text("review_status").$type<"pending_review" | "approved" | "rejected">(),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    // Shown to the customer on a rejection.
    reviewReason: text("review_reason"),
    // Who ticked "I own or have the rights to everything in this video,
    // including the music", and when.
    rightsAttestedBy: uuid("rights_attested_by").references(() => users.id, { onDelete: "set null" }),
    rightsAttestedAt: timestamp("rights_attested_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    renderedAt: timestamp("rendered_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_creatives_campaign").on(t.campaignId),
    check("creatives_aspect_check", sql`${t.aspectRatio} in ('16:9','9:16')`),
    check("creatives_motion_source_check", sql`${t.motionSource} in ('none','kling','luma','fal','veo')`),
    check("creatives_voice_source_check", sql`${t.voiceSource} in ('none','edge-tts','elevenlabs','fal')`),
    check("creatives_kind_check", sql`${t.kind} in ('standard','cinematic','upload')`),
    check(
      "creatives_review_status_check",
      sql`${t.reviewStatus} is null or ${t.reviewStatus} in ('pending_review','approved','rejected')`,
    ),
    check(
      "creatives_render_status_check",
      sql`${t.renderStatus} in ('queued','rendering','ready','failed')`,
    ),
    check(
      "creatives_youtube_upload_status_check",
      sql`${t.youtubeUploadStatus} in ('pending','uploading','done','failed')`,
    ),
    check(
      "creatives_youtube_channel_source_check",
      sql`${t.youtubeChannelSource} is null or ${t.youtubeChannelSource} in ('org','advertiser','external')`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Render queue. A table rather than Redis/Temporal: the only async work in this
// app is "encode this creative", the API and renderer already share a database,
// and `FOR UPDATE SKIP LOCKED` is a correct multi-consumer queue.
//
// See src/render/jobs.ts. Do not replace the claim query with a plain
// SELECT + UPDATE — with two renderer replicas that encodes the same creative
// twice and the later PUT silently wins.
// ---------------------------------------------------------------------------

export const renderJobs = pgTable(
  "render_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    creativeId: uuid("creative_id")
      .notNull()
      .references(() => creatives.id, { onDelete: "cascade" }),

    // queued -> running -> done | failed
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),

    // Identifies the container that holds the claim, so a job stuck in
    // 'running' can be traced to a specific replica in the Coolify logs.
    claimedBy: text("claimed_by"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    // Both the retry backoff and the crash-recovery mechanism: a job whose
    // worker died is picked up again once `runAfter` passes, without needing a
    // separate reaper process.
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),

    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The claim query's index: it filters on status + runAfter and orders by
    // runAfter. Without this the queue table-scans once it holds any history.
    index("idx_render_jobs_claim").on(t.status, t.runAfter),
    // One live job per creative. A double-enqueue (impatient user, retried
    // request) must not become two encodes of the same video.
    uniqueIndex("uq_render_jobs_creative_open")
      .on(t.creativeId)
      .where(sql`status in ('queued','running')`),
    check("render_jobs_status_check", sql`${t.status} in ('queued','running','done','failed')`),
  ],
);

// ---------------------------------------------------------------------------
// YouTube channels — where a rendered ad has to live before it can be an ad.
//
// A Google Ads video ad references an 11-character YouTube video id, never an
// MP4 URL, so every creative must be uploaded to *some* channel. There are two
// shapes and both are needed:
//
//  - 'org' (the default): the video goes to the 3PandaLabs channel. No consent
//    screen, no second OAuth grant, and it is the only shape that works for a
//    managed Option A advertiser, who typically has no YouTube channel at all.
//    Google Ads is happy to serve a video from a channel the ad account does
//    not own — linking a channel only buys earned views and remarketing.
//  - 'advertiser': the advertiser connects their own channel and owns the
//    creative outright. An upgrade offered in Settings, never a funnel step.
//
// A row here is the 'advertiser' case; its absence means the org channel. The
// org credential is a single platform-wide refresh token in the environment,
// exactly like the MCC one (see lib/youtube/env.ts) — it is not a row.
// ---------------------------------------------------------------------------

export const youtubeChannels = pgTable(
  "youtube_channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    // Google's own channel id ("UC..."), plus the title for display so Settings
    // can say which channel is connected without an API round trip.
    channelId: text("channel_id").notNull(),
    title: text("title"),

    // AES-256-GCM, same key and helper as the Google Ads tokens. This grant can
    // publish video to someone's channel, which is its own kind of damage —
    // there is no degrade-gracefully story for storing it in plaintext either.
    refreshTokenCiphertext: text("refresh_token_ciphertext").notNull(),
    scope: text("scope"),

    // active | revoked. Set to 'revoked' on an invalid_grant so Settings can
    // prompt a reconnect instead of every upload failing the same opaque way.
    status: text("status").notNull().default("active"),

    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [
    // One channel per advertiser. Connecting a second replaces the first rather
    // than leaving two grants where uploads could land on either.
    uniqueIndex("uq_youtube_channels_user").on(t.userId),
    check("youtube_channels_status_check", sql`${t.status} in ('active','revoked')`),
  ],
);

// ---------------------------------------------------------------------------
// YouTube upload queue.
//
// Its own queue rather than a step inside the render job, for one reason worth
// stating: an upload has to be retryable long after the render that produced it
// finished. An advertiser who connects their own channel in month three wants
// their back catalogue there, and a creative rendered before any channel
// existed has to be uploadable later without re-encoding it.
//
// Same claim mechanics as render_jobs — FOR UPDATE SKIP LOCKED, attempts with
// backoff, a partial unique index for idempotence. Deliberately NOT bounded by
// RENDER_CONCURRENCY: an upload is network-bound, not CPU-bound, and must not
// hold the box's only encode slot.
// ---------------------------------------------------------------------------

export const youtubeUploadJobs = pgTable(
  "youtube_upload_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    creativeId: uuid("creative_id")
      .notNull()
      .references(() => creatives.id, { onDelete: "cascade" }),

    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),

    claimedBy: text("claimed_by"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),

    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_youtube_upload_jobs_claim").on(t.status, t.runAfter),
    // One live upload per creative. Two concurrent uploads of the same file
    // would publish the same ad twice to the channel and leave the loser's
    // video id orphaned on YouTube, counting against the daily upload quota.
    uniqueIndex("uq_youtube_upload_jobs_creative_open")
      .on(t.creativeId)
      .where(sql`status in ('queued','running')`),
    check(
      "youtube_upload_jobs_status_check",
      sql`${t.status} in ('queued','running','done','failed')`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Subscriptions — the revenue model.
//
// Until this table existed, AdVault earned nothing at any customer count:
// `plan.monthlyFeeMinor` was 0 on every plan, no ledger row was ever written
// with type 'fee', and the only money that moved was ad spend passing straight
// through to Google. This is the row that makes a customer a paying customer.
//
// One live subscription per user (partial unique index below). Changing plan
// cancels and re-creates rather than mutating, so the invoice history always
// names the price it was actually charged at.
// ---------------------------------------------------------------------------

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    // Plan key from lib/pricing (in-offer, in-managed, us-offer, us-managed).
    planKey: text("plan_key").notNull(),
    // Denormalised from the plan so a later price-list edit cannot retroactively
    // change what an existing subscriber was sold.
    line: text("line").notNull(),
    currencyCode: text("currency_code").notNull(),
    // The fee agreed AT SIGNUP. Deliberately a copy: repricing the plan table
    // must never silently change an existing subscriber's bill. A price change
    // is a new subscription, not an UPDATE.
    amountMinor: integer("amount_minor").notNull(),

    // razorpay | stripe | paddle | manual. Which rail collects the money.
    // 'paddle' is the merchant-of-record path, where Paddle is the seller and
    // therefore carries the Indian GST/OIDAR obligation instead of us.
    provider: text("provider").notNull(),
    providerRef: text("provider_ref"),
    // Stripe sub_... / cus_... (0038), captured from the webhook so the plan
    // can follow the running ad (lib/planBilling): stopped at period end,
    // un-stopped, restarted off-session with the saved card.
    providerSubscriptionRef: text("provider_subscription_ref"),
    providerCustomerRef: text("provider_customer_ref"),
    // First period is the included month (0038): a $0 invoice / Stripe trial.
    firstMonthIncluded: boolean("first_month_included").notNull().default(false),
    includedUntil: timestamp("included_until", { withTimezone: true }),
    // Ad budget charged with every paid month (0041, "from $55 a month"): the
    // customer's chosen amount (min 3500 = $35), credited to the wallet each
    // month; changeable for the next invoice; 0 = none (customer-billed ad
    // accounts and every line other than evergreen).
    budgetRechargeMinor: integer("budget_recharge_minor").notNull().default(0),

    // pending  — created, first payment not yet confirmed
    // active   — paid and current
    // past_due — a charge failed; still serving, inside the grace window
    // canceled — ended deliberately
    // expired  — ended because dunning ran out
    status: text("status").notNull().default("pending"),

    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    // Cancel at the end of the paid period rather than immediately. Cutting
    // service off mid-period for someone who has already paid is a refund
    // problem we do not want.
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    canceledAt: timestamp("canceled_at", { withTimezone: true }),

    // Consecutive failed charges, reset to 0 on any success. Drives the dunning
    // ladder in lib/subscriptions.
    failedChargeCount: integer("failed_charge_count").notNull().default(0),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_subscriptions_user").on(t.userId),
    // Renewals are found by scanning for periods that have ended. Partial,
    // because canceled and expired rows are the majority over time and are
    // never due for anything.
    index("idx_subscriptions_due")
      .on(t.currentPeriodEnd)
      .where(sql`status in ('active','past_due')`),
    uniqueIndex("uq_subscriptions_provider_ref")
      .on(t.provider, t.providerRef)
      .where(sql`provider_ref is not null`),
    // At most one live subscription per user. Without this, a double-submitted
    // checkout bills someone twice a month forever and nothing notices.
    uniqueIndex("uq_subscriptions_one_live")
      .on(t.userId)
      .where(sql`status in ('pending','active','past_due')`),
    check("subscriptions_line_check", sql`${t.line} in ('offer','managed','evergreen')`),
    check("subscriptions_currency_check", sql`${t.currencyCode} in ('INR','USD')`),
    check(
      "subscriptions_provider_check",
      sql`${t.provider} in ('razorpay','stripe','paddle','manual')`,
    ),
    check(
      "subscriptions_status_check",
      sql`${t.status} in ('pending','active','past_due','canceled','expired')`,
    ),
    // A zero-amount subscription is the bug this table exists to fix. at_cost
    // customers get no subscription row at all rather than a free one, so
    // "how many people pay us" is answerable by counting rows.
    check("subscriptions_amount_check", sql`${t.amountMinor} > 0`),
  ],
);

// One row per billing period per subscription. Written BEFORE the charge is
// attempted, so a failed period is visible rather than absent — the same reason
// `payments` rows precede the provider call.
export const subscriptionInvoices = pgTable(
  "subscription_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    amountMinor: integer("amount_minor").notNull(),
    // The ad budget part of this invoice (0041): charged on top of
    // amount_minor and credited to the wallet when paid. 0 = none.
    budgetMinor: integer("budget_minor").notNull().default(0),
    currencyCode: text("currency_code").notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),

    // pending | paid | failed | voided
    status: text("status").notNull().default("pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    failureReason: text("failure_reason"),

    // Provider's invoice/payment id. Unique per subscription so a replayed
    // webhook cannot post the fee twice — the same guarantee the wallet's
    // (wallet_id, external_ref) index gives top-ups.
    externalRef: text("external_ref"),
    providerPayload: jsonb("provider_payload"),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_sub_invoices_sub").on(t.subscriptionId, t.periodStart),
    index("idx_sub_invoices_user").on(t.userId),
    uniqueIndex("uq_sub_invoices_ref")
      .on(t.subscriptionId, t.externalRef)
      .where(sql`external_ref is not null`),
    // One invoice per period. Makes the renewal sweep safe to re-run: a second
    // pass for the same period is a caught duplicate, not a second charge.
    uniqueIndex("uq_sub_invoices_period").on(t.subscriptionId, t.periodStart),
    check("sub_invoices_currency_check", sql`${t.currencyCode} in ('INR','USD')`),
    check("sub_invoices_status_check", sql`${t.status} in ('pending','paid','failed','voided')`),
    // >= 0 since 0038: the included first month is a $0 invoice.
    check("sub_invoices_amount_check", sql`${t.amountMinor} >= 0`),
    check("sub_invoices_period_check", sql`${t.periodEnd} > ${t.periodStart}`),
  ],
);

// ---------------------------------------------------------------------------
// Offer cycles — the monthly conversation.
//
// A local business does not advertise "we exist", it advertises "499 haircut
// till Sunday". The offer IS the ad, it changes every month, and that is what
// makes a monthly charge obvious to the customer: they are not buying a video
// subscription, they are buying this month's promotion going out.
//
// A shop owner will not log into a dashboard on the 1st of the month. They will
// reply to a WhatsApp message. So one row per subscription per month tracks
// that conversation: prompted -> answered -> previewed -> approved.
// ---------------------------------------------------------------------------

export const offerCycles = pgTable(
  "offer_cycles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, {
      onDelete: "set null",
    }),
    // The campaign this cycle refreshed, once one exists. Null on the offer
    // line, which produces creatives and no campaign at all.
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),

    // First instant of the cycle's month, UTC. The natural key for "have we
    // already asked this month" — see the unique index.
    periodMonth: timestamp("period_month", { withTimezone: true }).notNull(),

    // pending   — due, not yet asked
    // prompted  — message sent, waiting on a reply
    // answered  — the owner told us the offer
    // previewed — creatives rendered, approval requested
    // approved  — owner said yes; live or delivered
    // skipped   — no reply inside the window; the previous offer is left running
    status: text("status").notNull().default("pending"),

    // What the owner actually said, verbatim. Kept raw as well as parsed,
    // because the parse is a guess and the original is evidence.
    offerText: text("offer_text"),
    offerExpiresAt: timestamp("offer_expires_at", { withTimezone: true }),

    promptedAt: timestamp("prompted_at", { withTimezone: true }),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    previewedAt: timestamp("previewed_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    // Reminders are capped. Nagging a shop owner is how you get reported on
    // WhatsApp, and that costs the channel permanently, not just this customer.
    reminderCount: integer("reminder_count").notNull().default(0),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Exactly one cycle per user per month. This is what makes the scheduler
    // safe to run hourly: the second attempt in a month is a caught duplicate
    // rather than a second WhatsApp message to a real person.
    uniqueIndex("uq_offer_cycles_user_month").on(t.userId, t.periodMonth),
    index("idx_offer_cycles_open")
      .on(t.status, t.promptedAt)
      .where(sql`status in ('pending','prompted','answered','previewed')`),
    check(
      "offer_cycles_status_check",
      sql`${t.status} in ('pending','prompted','answered','previewed','approved','skipped')`,
    ),
  ],
);

// Inbound and outbound WhatsApp messages, for audit and for de-duplicating
// provider retries. Meta redelivers on any non-2xx, and a redelivered "yes"
// must not approve a second month's creative.
export const whatsappMessages = pgTable(
  "whatsapp_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    offerCycleId: uuid("offer_cycle_id").references(() => offerCycles.id, {
      onDelete: "set null",
    }),
    direction: text("direction").notNull(),
    // E.164, as the provider gives it.
    phone: text("phone").notNull(),
    body: text("body"),
    // Provider message id. Unique — this is the replay guard.
    providerRef: text("provider_ref"),
    status: text("status"),
    // Inbound photo / voice note (migration 0047): 'image' | 'audio'. The R2
    // copy is deleted once used (lib/offerSwap/whatsapp.ts); a voice note's
    // transcript stays with the message as the record of what was said.
    mediaType: text("media_type"),
    mediaKey: text("media_key"),
    transcript: text("transcript"),
    offerChangeId: uuid("offer_change_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_whatsapp_user").on(t.userId, t.createdAt),
    uniqueIndex("uq_whatsapp_provider_ref")
      .on(t.providerRef)
      .where(sql`provider_ref is not null`),
    check("whatsapp_direction_check", sql`${t.direction} in ('inbound','outbound')`),
  ],
);

// ---------------------------------------------------------------------------
// One-off add-on purchases.
//
// Separate from `subscriptions` rather than a status on it, because the two
// have genuinely different lifecycles: a subscription renews forever and its
// hard problem is dunning, while a purchase is charged once and its hard
// problem is that the thing it bought is PRODUCED MINUTES AFTER THE MONEY IS
// TAKEN and can fail afterwards. Folding one into the other would give every
// subscription row a nullable delivery state it never uses, and every purchase
// a dunning ladder that never runs.
// ---------------------------------------------------------------------------
export const purchases = pgTable(
  "purchases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The campaign the produced creative belongs to. Nullable because checkout
    // happens before the advertiser has necessarily picked one.
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),

    // Add-on key from lib/pricing (in-cinematic, us-cinematic).
    addOnKey: text("add_on_key").notNull(),
    sku: text("sku").notNull(),
    currencyCode: text("currency_code").notNull(),
    // The price agreed AT CHECKOUT, copied for the same reason subscriptions
    // copy theirs: repricing the list must never change what someone already
    // bought. Zero is legal here (the at_cost waiver still produces a real
    // artefact), so revenue queries must filter amount_minor > 0 rather than
    // assuming every row is a sale.
    amountMinor: integer("amount_minor").notNull(),

    provider: text("provider").notNull(),
    providerRef: text("provider_ref"),

    // pending -> paid -> producing -> delivered
    //                             \-> failed -> refunded
    status: text("status").notNull().default("pending"),

    // The generated CinematicBrief, snapshotted whole. Kept even on failure —
    // it is the only record of what the customer was going to receive, and the
    // first thing to look at when they ask why the ad was refused.
    brief: jsonb("brief"),

    // Production attempts. Generation is metered, so this is a spend counter as
    // much as a reliability one; lib/cinematic/policy caps it.
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    // new_ad only: renders spent from this order (first + redos, capped by
    // RENDERS_PER_AD in lib/newAd). Migration 0015.
    rendersUsed: integer("renders_used").notNull().default(0),

    // Offer combo (migration 0023, lib/siteOffer): the same offer also goes on
    // the business's SiteVault site. Mode 'paid' (+$2 line item), 'credit' (1
    // SiteVault credit), 'free' (SiteVault billing off, or admin/at_cost);
    // NULL = no website offer. Pushed after payment, retried by a sweep.
    siteOfferMode: text("site_offer_mode"),
    siteOfferText: text("site_offer_text"),
    siteOfferSlug: text("site_offer_slug"),
    siteOfferPushedAt: timestamp("site_offer_pushed_at", { withTimezone: true }),
    siteOfferError: text("site_offer_error"),
    siteOfferAttempts: integer("site_offer_attempts").notNull().default(0),

    // $10 website fee (migration 0024, lib/websiteFee): the SiteVault site this
    // 'website' purchase pays for, and whether SiteVault has published it.
    websiteSlug: text("website_slug"),
    websitePublishedAt: timestamp("website_published_at", { withTimezone: true }),
    websiteError: text("website_error"),
    websiteAttempts: integer("website_attempts").notNull().default(0),

    paidAt: timestamp("paid_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_purchases_user").on(t.userId, t.createdAt),
    // The replay guard. Both PSPs retry webhooks by design, and without this a
    // retried delivery charges a one-off sale twice.
    uniqueIndex("uq_purchases_provider_ref")
      .on(t.provider, t.providerRef)
      .where(sql`provider_ref is not null`),
    // The renderer's work queue. Partial because delivered rows accumulate
    // forever and are never producible again.
    index("idx_purchases_producible").on(t.createdAt).where(sql`status = 'paid'`),
    check("purchases_currency_check", sql`${t.currencyCode} in ('INR','USD')`),
    check("purchases_sku_check", sql`${t.sku} in ('cinematic','new_ad','cinematic_pack','site_offer','website','offer_change')`),
    check(
      "purchases_site_offer_mode_check",
      sql`${t.siteOfferMode} is null or ${t.siteOfferMode} in ('paid','credit','free')`,
    ),
    check(
      "purchases_provider_check",
      sql`${t.provider} in ('razorpay','stripe','paddle','manual','pack')`,
    ),
    check(
      "purchases_status_check",
      sql`${t.status} in ('pending','paid','producing','delivered','failed','refunded','cancelled')`,
    ),
    check("purchases_amount_check", sql`${t.amountMinor} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// Ad performance — one row per campaign per Google report date.
//
// Filled by the renderer's READ-ONLY sweep (render/adMetricsSync.ts) from a
// googleAds:search query; nothing here ever mutates anything at Google. The
// date is Google's report date in the ad account's timezone, which is why it is
// a `date` and not a timestamp. Rows for the last few days are overwritten on
// every pass because Google restates recent figures (invalid-traffic filtering).
//
// Counts are bigint (Google reports int64) read back as JS numbers — a single
// local campaign is many orders of magnitude below 2^53.
// ---------------------------------------------------------------------------

// Visits to advault.3pandalabs.com from an ad click (0045, lib/siteVisits):
// a counter per (campaign, day, path). No IP, no user agent, no visitor id.
export const campaignSiteVisits = pgTable(
  "campaign_site_visits",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    path: text("path").notNull(),
    visits: integer("visits").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.day, t.path] }), index("idx_campaign_site_visits_day").on(t.day)],
);

// Landing counter by utm tags (0057, lib/funnel). Empty string = tag absent.
// No IP, user agent or visitor id.
export const utmSiteVisits = pgTable(
  "utm_site_visits",
  {
    day: date("day", { mode: "string" }).notNull(),
    utmSource: text("utm_source").notNull().default(""),
    utmMedium: text("utm_medium").notNull().default(""),
    utmCampaign: text("utm_campaign").notNull().default(""),
    visits: integer("visits").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.utmSource, t.utmMedium, t.utmCampaign] })],
);

// First-party funnel events (0063, lib/funnelEvents). Coarse device/browser
// only; no IP, user agent, free text or place ids. Purged after 90 days.
export const funnelEvents = pgTable(
  "funnel_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    anonId: text("anon_id").notNull(),
    userId: uuid("user_id"),
    event: text("event").notNull(),
    step: text("step"),
    props: jsonb("props").$type<Record<string, string | number | boolean>>().notNull().default({}),
    device: text("device").notNull().default("unknown"),
    browser: text("browser").notNull().default("other"),
  },
  (t) => [index("funnel_events_created_idx").on(t.createdAt), index("funnel_events_anon_idx").on(t.anonId, t.createdAt)],
);

// Pool of Meta ad accounts the managed flow spreads campaigns over (0056).
// Empty table = the single env account (META_ADS_AD_ACCOUNT_ID), unchanged.
export const metaAdAccounts = pgTable("meta_ad_accounts", {
  adAccountId: text("ad_account_id").primaryKey(),
  pageId: text("page_id"),
  instagramActorId: text("instagram_actor_id"),
  status: text("status").$type<"active" | "paused" | "disabled">().notNull().default("active"),
  dailySpendCapCents: integer("daily_spend_cap_cents").notNull().default(20000),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Meta ads performance per campaign per day (0055). Display only: Meta spend
// for internal products is paid by 3PandaLabs and never touches a wallet.
// spend_micros = spend in millionths of the ad account's currency (USD).
export const metaAdDailyMetrics = pgTable(
  "meta_ad_daily_metrics",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    impressions: bigint("impressions", { mode: "number" }).notNull().default(0),
    reach: bigint("reach", { mode: "number" }).notNull().default(0),
    linkClicks: bigint("link_clicks", { mode: "number" }).notNull().default(0),
    spendMicros: bigint("spend_micros", { mode: "number" }).notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.date] })],
);

export const campaignDailyMetrics = pgTable(
  "campaign_daily_metrics",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    impressions: bigint("impressions", { mode: "number" }).notNull().default(0),
    // metrics.video_trueview_views — see lib/adMetrics/policy.ts for why that
    // field and not the pre-v22 metrics.video_views.
    views: bigint("views", { mode: "number" }).notNull().default(0),
    clicks: bigint("clicks", { mode: "number" }).notNull().default(0),
    // Micros of the ad account's currency, exactly as Google reports them.
    // Converted to minor units only at the edge (lib/adMetrics/policy.ts).
    costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_campaign_daily_metrics").on(t.campaignId, t.date),
    index("idx_campaign_daily_metrics_date").on(t.date),
  ],
);

// Results-screen breakdowns (migration 0035, lib/adMetrics/segments.ts): one
// row per (campaign, report date, dimension, segment), same counts as
// campaign_daily_metrics. Read-only copy of Google's reports.
export const campaignSegmentMetrics = pgTable(
  "campaign_segment_metrics",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    // age | gender | device | network | hour | postal | city (CHECK)
    dimension: text("dimension").notNull(),
    // Google's enum / hour number / geoTargetConstants/<id>
    segment: text("segment").notNull(),
    // Resolved place name for postal/city rows; NULL otherwise.
    label: text("label"),
    impressions: bigint("impressions", { mode: "number" }).notNull().default(0),
    views: bigint("views", { mode: "number" }).notNull().default(0),
    clicks: bigint("clicks", { mode: "number" }).notNull().default(0),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("uq_campaign_segment_metrics").on(t.campaignId, t.date, t.dimension, t.segment)],
);

// Prepaid vendor balances over time (migration 0018). fal's credit balance is
// read hourly by the renderer (render/falBalanceWatch.ts); the readings size
// the low-balance alert from the real spend rate (lib/vendors/balancePolicy.ts).
export const vendorBalanceSnapshots = pgTable(
  "vendor_balance_snapshots",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedByDefaultAsIdentity(),
    vendor: text("vendor").notNull(),
    // Millionths of the currency unit, so cents-and-below survive exactly.
    balanceMicros: bigint("balance_micros", { mode: "number" }).notNull(),
    currencyCode: text("currency_code").notNull().default("USD"),
    alertLevel: text("alert_level").notNull().default("ok"),
    alerted: boolean("alerted").notNull().default(false),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_vendor_balance_snapshots_vendor_taken").on(t.vendor, t.takenAt)],
);

// ---------------------------------------------------------------------------
// Client attestation & compliance (migration 0043, lib/compliance).
//
// ad_attestations and terms_acceptances are APPEND-ONLY: a trigger refuses
// UPDATE/DELETE/TRUNCATE, except an UPDATE that only blanks ip_address /
// user_agent (account deletion). App code only inserts. No foreign keys on
// purpose: the rows outlive the campaign, creative or purchase they describe.
// ---------------------------------------------------------------------------

export const adAttestations = pgTable(
  "ad_attestations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id"),
    creativeId: uuid("creative_id"),
    purchaseId: uuid("purchase_id"),
    userId: uuid("user_id").notNull(),
    action: text("action").$type<"order" | "generate" | "redo" | "upload" | "launch" | "website">().notNull(),
    attestationTextVersion: text("attestation_text_version").notNull(),
    exactTextSnapshot: text("exact_text_snapshot").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    contentSnapshot: jsonb("content_snapshot").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ad_attestations_campaign").on(t.campaignId, t.createdAt), index("idx_ad_attestations_user").on(t.userId)],
);

export const termsAcceptances = pgTable(
  "terms_acceptances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    version: text("version").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_terms_acceptances_user").on(t.userId, t.createdAt)],
);

export const adReports = pgTable(
  "ad_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    reason: text("reason").notNull(),
    details: text("details"),
    reporterEmail: text("reporter_email"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    status: text("status").$type<"open" | "dismissed" | "actioned">().notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    handledBy: uuid("handled_by"),
    handledAt: timestamp("handled_at", { withTimezone: true }),
  },
  (t) => [index("idx_ad_reports_status").on(t.status, t.createdAt), index("idx_ad_reports_ip").on(t.ipAddress, t.createdAt)],
);

// One-tap sign-in from SiteVault (0044, lib/signinHandoff): each handoff
// token's nonce, inserted once, so a token works a single time.
export const signinHandoffNonces = pgTable(
  "signin_handoff_nonces",
  {
    nonce: text("nonce").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("idx_signin_handoff_nonces_expires").on(t.expiresAt)],
);

// ---------------------------------------------------------------------------
// "Change my offer" (migration 0047, lib/offerSwap). One row per requested
// offer change on a launched campaign (kind 'offer'), plus at most one
// no-offer base cut per campaign (kind 'base'). A change is a cheap re-cut of
// the launched ad, published as NEW creatives and added to the same ad group
// as a NEW ad; the old ad is paused/removed only once Google approves it.
// ---------------------------------------------------------------------------

export const OFFER_CHANGE_STATUSES = [
  "rendering",
  "preview",
  "awaiting_payment",
  "publishing",
  "pending_google",
  "parked",
  "live",
  "ended",
  "disapproved",
  "failed",
  "cancelled",
  "superseded",
] as const;
export type OfferChangeStatus = (typeof OFFER_CHANGE_STATUSES)[number];

export const offerChanges = pgTable(
  "offer_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"offer" | "base">().notNull().default("offer"),
    offerText: text("offer_text"),
    callToAction: text("call_to_action"),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    endsAtInferred: boolean("ends_at_inferred").notNull().default(false),
    source: text("source").$type<"web" | "whatsapp">().notNull().default("web"),
    status: text("status").$type<OfferChangeStatus>().notNull().default("rendering"),
    // included = the plan's one change this month; paid = $2; exempt = admin / at_cost.
    charge: text("charge").$type<"included" | "paid" | "exempt">(),
    billingMonth: date("billing_month", { mode: "string" }),
    priceMinor: integer("price_minor").notNull().default(0),
    purchaseId: uuid("purchase_id").references(() => purchases.id, { onDelete: "set null" }),
    newPhotoAssetId: uuid("new_photo_asset_id").references(() => assets.id, { onDelete: "set null" }),
    googleAdResourceName: text("google_ad_resource_name"),
    replacedAdResourceName: text("replaced_ad_resource_name"),
    offerCycleId: uuid("offer_cycle_id").references(() => offerCycles.id, { onDelete: "set null" }),
    reviewPhrases: jsonb("review_phrases").$type<{ phrase: string; reason: string }[]>(),
    error: text("error"),
    opsAlertedAt: timestamp("ops_alerted_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    googleAddedAt: timestamp("google_added_at", { withTimezone: true }),
    liveAt: timestamp("live_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_offer_changes_campaign").on(t.campaignId, t.createdAt),
    check("offer_changes_kind_check", sql`${t.kind} in ('offer','base')`),
  ],
);

// Leads inbox (0050, lib/leads): quote / call-back / booking requests sent
// from a customer's SiteVault site. user_id NULL = SiteVault named no owner we
// could match (stored, ops alerted). Deleted with the account.
export type LeadKind = "quote" | "callback" | "booking";
/** A booking starts "requested" (the SiteVault contract), every other kind "new". */
export type LeadStatus = "new" | "requested" | "contacted" | "confirmed" | "declined" | "done";
export type LeadSource = { referrerHost?: string; utmSource?: string; utmCampaign?: string };

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    ownerEmail: text("owner_email"),
    siteSlug: text("site_slug").notNull(),
    kind: text("kind").$type<LeadKind>().notNull(),
    status: text("status").$type<LeadStatus>().notNull().default("new"),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    email: text("email"),
    message: text("message"),
    bestTime: text("best_time"),
    photoUrls: jsonb("photo_urls").$type<string[]>().notNull().default([]),
    bookingService: text("booking_service"),
    bookingDurationMin: integer("booking_duration_min"),
    bookingStart: timestamp("booking_start", { withTimezone: true }),
    bookingEnd: timestamp("booking_end", { withTimezone: true }),
    bookingTimezone: text("booking_timezone"),
    source: jsonb("source").$type<LeadSource>(),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    idempotencyKey: text("idempotency_key").notNull(),
    ownerEmailedAt: timestamp("owner_emailed_at", { withTimezone: true }),
    customerEmailedStatus: text("customer_emailed_status"),
    reviewRequestedAt: timestamp("review_requested_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("leads_slug_idempotency_key").on(t.siteSlug, t.idempotencyKey),
    index("idx_leads_user").on(t.userId, t.createdAt),
    index("idx_leads_site_slug").on(t.siteSlug, t.createdAt),
    check("leads_kind_check", sql`${t.kind} in ('quote','callback','booking')`),
    check("leads_status_check", sql`${t.status} in ('new','requested','contacted','confirmed','declined','done')`),
  ],
);

// Ambassador referral payments (0061, lib/ambassador): the real payments that make a referred user "paying".
export const ambassadorPayments = pgTable("ambassador_payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  sourceKind: text("source_kind").notNull(),
  sourceId: text("source_id").notNull(),
  stripeRefs: text("stripe_refs").array().notNull().default(sql`'{}'::text[]`),
  paidAt: timestamp("paid_at", { withTimezone: true }).notNull().defaultNow(),
  refundedAt: timestamp("refunded_at", { withTimezone: true }),
  renewal: boolean("renewal").notNull().default(false),
});

// Referral program (0052, lib/referrals). See the migration for what each holds.
export const referralPartners = pgTable("referral_partners", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  code: text("code").notNull().unique(),
  payoutEmail: text("payout_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const referralClicks = pgTable(
  "referral_clicks",
  {
    partnerUserId: uuid("partner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    app: text("app").notNull(),
    clicks: integer("clicks").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.partnerUserId, t.day, t.app] })],
);

export const referralCommissions = pgTable(
  "referral_commissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partnerUserId: uuid("partner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    customerUserId: uuid("customer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    app: text("app").notNull(),
    sourceKind: text("source_kind").notNull(),
    sourceId: text("source_id").notNull(),
    stripeEventId: text("stripe_event_id").notNull(),
    stripeRefs: text("stripe_refs").array().notNull().default(sql`'{}'::text[]`),
    currencyCode: text("currency_code").notNull(),
    grossMinor: integer("gross_minor").notNull(),
    revenueMinor: integer("revenue_minor").notNull(),
    rateBps: integer("rate_bps").notNull(),
    originalAmountMinor: integer("original_amount_minor").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    refundedRevenueMinor: integer("refunded_revenue_minor").notNull().default(0),
    status: text("status").notNull().default("pending"),
    customerPaidAt: timestamp("customer_paid_at", { withTimezone: true }).notNull(),
    payableAt: timestamp("payable_at", { withTimezone: true }).notNull(),
    payoutAt: timestamp("payout_at", { withTimezone: true }),
    payoutRef: text("payout_ref"),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversalReason: text("reversal_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("uq_referral_commissions_event").on(t.stripeEventId),
    uniqueIndex("uq_referral_commissions_source").on(t.sourceKind, t.sourceId),
    index("idx_referral_commissions_partner").on(t.partnerUserId, t.status),
    check("referral_commissions_status_check", sql`${t.status} in ('pending','payable','paid','reversed')`),
  ],
);
