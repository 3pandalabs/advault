# AdVault India launch with Google Play Billing: plan

Status: PLAN ONLY (2026-12-23). Nothing here is built, merged or deployed. Docs-only PR.
Owner approved the plan request. For AdVault only this is an exception to two standing decisions
("USA first, India only for free apps" and "Android apps take no payments, website only"). Other apps are
unchanged; RsvpVault stays free. The owner accepts a profit margin of roughly zero in India, so this plan
optimises for **launchability**, and still shows the real numbers.

**Read section A first: the owner changed the model to all-in, Play only, one interface. It overrides the fee-only recommendation in sections 0, 2, 6, 11 and 12.**

Desk research, not legal advice. Items marked VERIFIED were read from a primary or official page on
2026-12-23. Anything an Indian adviser must confirm is in section 10.

Contact details used anywhere public: "AdVault by 3PandaLabs", 3pandas@3pandalabs.com, +1 (332) 316-8453.
No personal names or postal address appear in this plan or in any text it proposes.

---

## A. DECISION UPDATE (owner, 2026-12-23): all-in, Play only, one interface

**This section replaces the "recommend fee-only" advice in sections 0, 2, 6, 11 and 12 wherever they conflict.** Owner decision: customers pay ONLY AdVault, ONLY through Google Play, in ONE interface (the Android app). AdVault pays Google Ads itself (the "all-in" model). Thin or negative margin is accepted. The only thing that overrides this is a real legal or compliance blocker. Fee-only (the shop pays Google directly, section 2 row C) stays documented as the **fallback** if a validateOnly test or Google's verification fails.

**Is there a legal BLOCKER? No. The desk research found none (section A.2).** It found three UNVERIFIED items that can still break the model for operational reasons (Google accepting the LLC as payer, GST on ad spend, an adviser's view of FEMA/GST registration). The first P0 step is the two cheap tests that settle the first two.

### A.1 First P0 step: the two cheap `validateOnly` tests (1 day, no spend)

They gate the all-in model. Both use only `validateOnly: true` mutates on a throw-away Google Ads account (nothing is created or charged; the existing launch route already supports `validateOnly`). Owner action: create one INR test sub-account (needs login, no spend) and one USD test sub-account under the manager account.

| Test | Question | How | Pass means | Fail means |
|---|---|---|---|---|
| T1 | Does Google Ads accept the LLC's US payments profile and USD Mercury card for an **INR** sub-account, and what is the INR daily minimum? | In the INR test account: add the LLC payments profile as billing setup (UI step, one time), then `validateOnly` a Demand Gen launch at Rs 100/day and read `budget_per_day_minimum_error_details` | Billing accepted; real INR floor known | Needs T2, or an Indian payments profile (out of scope): fall back to fee-only |
| T2 | Can a **USD** sub-account run Demand Gen **targeting India** (PIN, city, radius, Hindi language)? | `validateOnly` launch in the USD account with `IN` geo targets and language `hi` | Indian shops can be USD sub-accounts paid from the existing card with no INR billing code at all | INR account is mandatory, so T1 must pass |

Also read, in the same session (free): the verification tasks Google shows on each test sub-account (which question, which documents) and who is shown as "Ads funded by". Record all answers in this file under Fact check rows 10, 12, 12b, 13.

### A.2 Legal blockers check (all-in model)

Status: BLOCKER = cannot proceed as designed; MANAGEABLE = a known rule we can comply with; UNVERIFIED = no primary source found, adviser must confirm. Desk research, not legal advice.

| # | All-in risk | Status | What I found (source) | What an Indian adviser must confirm |
|---|---|---|---|---|
| 1 | The LLC (a US entity) pays Indian-targeted ad spend to Google in USD | MANAGEABLE (law) / UNVERIFIED (Google acceptance) | No source says a foreign company may not pay Google for ads that target India. FEMA binds persons resident in India, not a US LLC paying a Google entity abroad (general principle, UNVERIFIED for this case). Whether Google Ads accepts a US payments profile for an INR account is the open operational question (T1; Google says some payment methods can't be used with non-local currencies: https://support.google.com/google-ads/answer/2375433). | That no Indian filing or approval is needed for a foreign advertiser targeting India; the right currency and entity for the Google billing. |
| 2 | GST on ad spend billed to the LLC | UNVERIFIED (margin risk, not a legal bar) | Google charges 18% GST on invoices to India **billing addresses**, split CGST+SGST or IGST (https://support.google.com/paymentscenter/answer/7398224). The LLC has a US address and no GSTIN. If Google bills the LLC's US profile, India GST should not apply; if an INR account is billed by Google India it does, and the LLC cannot claim input credit. Worst case +18% on the budget: +Rs 592 a shop a month at Rs 3,290 (section A.3 shows the row). | Whether an INR account paid by a US profile is billed with or without India GST; whether the LLC needs a GST registration for anything. |
| 3 | RBI/FEMA angle: a foreign entity receives INR via Play and pays Google | MANAGEABLE / UNVERIFIED | Indian shops pay Google Play in INR; Google collects and remits the GST and pays the LLC in USD (https://support.google.com/product-documentation/answer/15152449, https://support.google.com/googleplay/android-developer/answer/1169947). The LLC never receives rupees in India and holds no Indian account. RBI's e-mandate framework (https://rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=13374) binds issuers and Play as merchant; our price is far under Rs 15,000. Whether a shop's purchase from Google (a foreign-owned service) raises anything for the shop, such as TDS or remittance rules, is not covered anywhere I found. | That a business buyer paying Google Play for a foreign developer's service needs no TDS, equalisation levy (abolished 1 Apr 2025 per desk research) or remittance step; that the LLC's receipts need no Indian registration. |
| 4 | Google's rule on reselling and "who pays" | UNVERIFIED | Google requires a separate account per end-advertiser, the manager answers Yes to "agency", and "for verified agency accounts your client's payment profile will be used"; disclosures read "Ads funded by (payment profile name)" (https://support.google.com/adspolicy/answer/15577076, https://support.google.com/adspolicy/answer/6086450). Nothing says an agency may not pay and re-bill its client (that is how agencies work), but nothing says Google accepts "the manager's profile pays" without the client's own verification either. We already answered Yes (29 Nov) and who-pays "3PANDALABS LLC" (23 Dec) for our own account. Each shop's sub-account must be verified with the shop's own legal name and documents. Google may also show "Ads funded by 3PANDALABS LLC" on an Indian shop's ad. | What Google actually asks per shop sub-account (T1/T2 session) and whether it will accept the LLC as payer. If Google insists on the client's profile, the model becomes fee-only (fallback). |
| 5 | Play policy on bundling ad spend into the in-app price | MANAGEABLE | The Payments policy says subscriptions and "cloud software or services" must use Play Billing and the price must be stated clearly and match the Play billing screen (https://support.google.com/googleplay/android-developer/answer/9858738). Nothing found forbids a subscription whose price covers a service that includes third-party media buying. Play's 15% and GST apply to the whole price, which is the margin cost. | That the listing and paywall copy describe the product honestly ("includes your ad budget"). |
| 6 | Consumer protection and CCPA dark-pattern rules | MANAGEABLE | Treat small shops as consumers; plain pricing; two-tap cancel through Play; disclose that Play's fee, GST and Google's cost are inside the price; no hidden renewal; refund rules follow Play (desk research rows 7a/7b: https://www.jsalaw.com/newsletters-and-updates/ccpa-issues-guidelines-for-prevention-and-regulation-of-dark-patterns-2023/). | Wording of auto-renewal and fee disclosure; whether an India grievance officer is needed. |
| 7 | Online Gaming Act and other banned ad categories | MANAGEABLE (higher stakes in all-in) | We make the ad and we also pay for and place it, which is closer to "making and publishing" than fee-only. Up to 2 years and/or Rs 50 lakh for advertising a money game (secondary sources, Fact check 15). The hard filter (section 8.1) is a launch precondition either way. | Whether the "ad maker/payer" role carries more exposure than fee-only. |
| 8 | Income tax, permanent establishment, treaty | MANAGEABLE / UNVERIFIED | Desk research: SEP thresholds Rs 2 crore or 3 lakh users, treaty needs a US TRC and Form 10F for a pass-through LLC, online ad payments held not royalty. Unchanged by all-in. | Section 10 items 1-3. |
| 9 | Trademark "AdVault" | UNVERIFIED | Unchanged: search IP India and the USPTO. | Section 10 item 4. |

Conclusion: **no BLOCKER found.** Row 2 and row 4 can change the economics or force the fallback, and rows 1, 3 need an adviser's confirmation before taking money. Do not start charging real customers until T1/T2 results and the adviser's sign-off on rows 1-4 are recorded here.

### A.3 All-in pricing (GST-inclusive Play price, Rs 94 per US$, budget at the practical Google minimum)

Assumptions as in section 2: Play fee 15% taken after removing 18% GST (UNVERIFIED; on gross price add about 0.15 x GST), payout FX 1.5% (UNVERIFIED), Mercury FX 3% on non-USD spend (VERIFIED) when the INR account is paid by the USD card, render Rs 260 (one standard ad a month, no credits), support Rs 100. Ad budget: Rs 3,290 a month is about US$35 (2 days a week at the Rs 470 floor); Rs 2,044 is 1 day a week (4.35 days at Rs 470). Both budget figures depend on the INR floor from T1 (UNVERIFIED).

| Price point | Play price | Budget to Google | Ex-GST | Play fee | Net to LLC | Payout FX | Mercury FX | Render | Support | **Margin / shop / month** |
|---|---|---|---|---|---|---|---|---|---|---|
| Cheapest viable "Starter" (1 ad day a week) | **Rs 3,499** | 2,044 | 2,965 | 445 | 2,520 | 38 | 61 | 260 | 100 | **+17** (about zero) |
| Reference: Rs 3,999 with the 2-day budget | Rs 3,999 | 3,290 | 3,389 | 508 | 2,881 | 43 | 99 | 260 | 100 | **-911** (negative) |
| Break-even "Standard" (2 ad days a week) | **Rs 5,299** | 3,290 | 4,491 | 674 | 3,817 | 57 | 99 | 260 | 100 | **+11** (about zero) |
| Comfortable "Growth" (2 ad days a week) | **Rs 5,999** | 3,290 | 5,084 | 763 | 4,321 | 65 | 99 | 260 | 100 | **+508** |
| Standard, USD sub-account paid from the USD card (no Mercury FX) | Rs 5,299 | 3,290 | 4,491 | 674 | 3,817 | 57 | 0 | 260 | 100 | +110 |
| Standard if GST 18% is added to the ad spend (worst case, row 2) | Rs 5,299 | 3,290 + 592 | 4,491 | 674 | 3,817 | 57 | 99 | 260 | 100 | **-581** |
| Rs 1,499 as in the owner's first example | Rs 1,499 | 3,290 | 1,270 | 191 | 1,080 | 16 | 99 | 260 | 100 | **-2,685** |

Everything is per shop per month. Cash float: the LLC pays Google about a month before Play pays out (payout timing UNVERIFIED), about one month of budget a shop, about Rs 3,290.

Recommendation, "launchable first, margin second": launch **one plan at Rs 5,299 ("Standard", 2 ad days a week)** at about zero margin, because it is the smallest plan whose reach is credible and it needs no unproven product change. Add the **Rs 3,499 Starter** only if the Reach Planner pull (section 4) shows one ad day a week still reaches a useful number of people, and the product allows a budget below the US-style Rs 3,300 minimum top-up. Keep Rs 5,999 as the price if the owner wants a cushion against GST-on-ad-spend or FX drift (in the worst-case GST row it is still about Rs -84, so about Rs 6,500 would be needed to cover it). Never launch below the break-even in the table; the Rs 1,499 example loses about Rs 2,700 a shop.

Play prices must be allowed points in the Console (Fact check row 7). The fixed monthly budget is part of the plan (no top-ups in India P0), so the cash exposure per shop is bounded by the plan.

### A.4 The full flow, one interface (the Android app, zero web steps)

1. **Install** from Google Play. Opening the app asks "India or United States" and language (English/Hindi); India sets the account region at signup (never from IP). No web page is needed. (Password-reset links arrive by email and should open the app through Android App Links; confirm in P0 testing.)
2. **Sign up** in the app: email and password, mobile (+91), business name as the shop calls it, **shop legal name** as on its registration (see below), business type, business category. The category runs through the blocked-category filter immediately.
3. **Subscribe** through Google Play (UPI AutoPay or card) on the in-app paywall: the price, "includes your Google ad budget of about Rs X a month", how to cancel. No Stripe, no web link, no web text.
4. **Upload** photos and logo, enter the offer (camera/gallery through the browser file inputs the app already uses). Two attestation ticks (existing). RERA number and regulator site for property.
5. **Choose the area**: PIN code or city and a radius, in the app. Budget is fixed by the plan.
6. **AdVault makes the video** and shows it in the app for approval. It is uploaded to the org channel **UNLISTED**.
7. **AdVault does the Google side**: creates or links the shop's INR sub-account (or USD, per T1/T2), answers verification with the shop's legal name and "who pays", attaches billing, launches. The shop sees only "your ad account is being set up" and gets an email when live (existing wording and mail).
8. **Reports** in the app, in IST, English or Hindi, monthly and live. Cancel through the Play subscription page link inside the app; the ad runs to period end.

**Google Ads verification data collected in the app:** shop legal name (exactly as registered), business type, shop trade name, owner mobile and email, optional GSTIN, shop's city and state for Google's records. Nothing else.

**Open point against "one interface":** Google may require the shop's registration document and a photo ID of an authorised representative for each client sub-account, and may email the shop (Fact check row 13). That is a second interface. Options for the owner: (a) wait for T1/T2 to see whether Google asks at all for a manager-paid account; (b) collect a registration document in the app, store it encrypted, delete after verification, and upload it ourselves (DPDP duties then apply to a sensitive document); (c) send the shop to Google's own page for that single step. **Recommend (a), then (c)**, and avoid (b) unless Google demands it.

### A.5 What changes in the technical design (all-in)

- **Billing**: Play subscription is the only charge (section 5 unchanged). Plans carry a fixed ad budget: new plan rows `in-standard`, optional `in-starter`, `in-growth` in `lib/pricing` with `monthlyFeeMinor` = the Play price and a bundled budget (`bundledAdBudgetMinor` already exists in `monthlyQuoteMinor`). The existing Stripe $55-model plumbing is not reused for India.
- **Wallet**: the platform-billing model already fronts spend and bounds exposure (`lib/wallet`, `spendSync`, Mercury card limit, card freeze). For India each paid Play month credits a **fixed budget** to a per-shop India ledger line (INR), so `spendSync` can pause on lapse (`on_hold`, `expired`, `revoked`). Decide INR or USD ledger after T1/T2.
- **Google account creation**: the manager account cannot create accounts until a linked one has spent over US$1,000 (`infra/managed-billing.md`), so for the first shops an operator creates each INR (or USD) account by hand and the shop does nothing. That is a per-shop ops step (about 15 minutes) and a scaling limit; the plan includes tooling for the ntfy alert and checklist (the US flow exists).
- **Mercury card per shop** in USD with a limit sized to the month's budget plus an FX buffer (`lib/billing/managedCard.ts`); alerts to add the card by hand until monthly invoicing (existing step).
- **`routes/launch.ts`**: read the account's real currency from Google; `currency_mismatch` stays but compares correctly.
- **GST/invoice**: our records of Play's net payout per shop for revenue; a customer-facing GST invoice is Play's (Fact check row 3), whether business buyers get one is UNVERIFIED (adviser). We keep an internal ledger and a monthly statement in the app; we do not issue GST invoices ourselves.
- **Copy**: "every dollar goes to Google" is not used in India at all; India says "Your plan includes about Rs X of Google ad budget. AdVault pays Google for you."

### A.6 Revised effort (P0 now includes the all-in items)

| Change vs section 11 | Days |
|---|---|
| New first step: T1/T2 validateOnly tests and verification-task read (owner creates the two test sub-accounts) | +1 |
| All-in INR billing moved from P1 to P0 (per-shop India ledger, fixed bundled budget, Mercury USD card with FX buffer, `launch.ts` currency read-back, pause on Play lapse, tests) | +8 |
| GST/revenue records and the in-app statement (no invoicing by us) moved from P1 to P0 | +3 |
| INR sub-account operator flow and checklist (manual create under the manager account, alert, link, match) | +2 |
| Customer-billed onboarding and verification work (previous P0-7, 4 days) shrinks because Google steps are ours: shop legal name only, no shop-side payment setup | -1 |
| **New P0 total** | **about 53 working days** (was 40), about 11 calendar weeks for one developer |
| **New P1 total** | **about 24 working days** (was 35: all-in billing 8 and GST 3 moved up): web checkout 6, Hindi voice and languages 4, DPDP tooling 4, reach calibration 2, alternative billing 5 only above about 1,000 shops, Meta for India 3 |

Fee-only fallback (documented, not built unless T1/T2 or Google's verification fail): reuse the pilot's `customer` billing; P0 would drop to about 43 days; margin about +Rs 700 per shop; the shop completes Google payment setup in Google's own UI (a second interface, which is why the owner chose all-in).

### A.7 Open questions for this decision (each with a recommendation)

1. Launch plan: Rs 5,299 Standard alone, or add Rs 3,499 Starter? **Recommend Standard alone first**, Starter only after the Reach Planner pull.
2. Will the owner create the two test sub-accounts (INR and USD, no spend) so T1/T2 can run first? **Recommend yes, this week.**
3. If Google asks the shop for documents: option (a), (b) or (c) in A.4? **Recommend (a) then (c).**
4. Accept the cash float (about one month of budget a shop, about Rs 3,290) and a per-shop Mercury card limit with an FX buffer? **Recommend yes**, capped to 50 active shops until the float is proven.
5. Accept a GST-on-ad-spend worst case (-Rs 581 a shop at Rs 5,299)? **Recommend yes for the first 20 shops**; adviser answer (row 2) before scaling, otherwise move to Rs 5,999.
6. Engage an Indian adviser now for rows 1-4 in A.2 (needed before taking real money)? **Recommend yes.**
7. Still open from section 12: Hindi first, trial or intro price (none), trademark search (yes), updating the standing decisions and `CLAUDE.md` "Android payments" section after approval (yes).

---

## 0. Summary and the three things that change the example (partly superseded by section A)

1. **The example margin is wrong, and the example ad budget cannot launch.**
   - Prices on Google Play in India include GST (VERIFIED, see Fact check). A Rs 1,499 plan is about Rs 1,270 before GST. Google keeps its fee and the GST first.
   - Google's Demand Gen minimum is US$5 a day "or the equivalent in local currency" (VERIFIED, enforced by the Google Ads API since 1 Apr 2026). At about Rs 94 per US$ (UNVERIFIED for today, see Fact check) that is about **Rs 470 a day**, not Rs 150 (the pilot floor, `INDIA_MIN_DAILY_BUDGET_INR`) and not Rs 100 (`PLANS["in-managed"].minDailyBudgetMinor`). A Rs 900 monthly budget is below even one day a week at the floor.
   - Cheapest launchable budget with our existing "spread" scheduling is about US$35 a month, about **Rs 3,300**.
2. **With the owner's own all-in model (we pay Google), break-even is about Rs 5,300 a month, not Rs 1,499.** At Rs 1,499 all-in we lose about Rs 220 per shop per month.
3. **Recommendation: launch India with the shop paying Google directly (customer billing) and Play Billing only for AdVault's service fee.** This is the path the India pilot already built (`billing_mode=customer`, `/in/` pricing already says "paid by you to Google"). It removes the INR-account and USD-card problem, FX loss, GST on ad spend, cash float and the "who pays" verification question. At Rs 1,499 it earns about Rs 700 a month per shop; at Rs 999 about Rs 350. The all-in model stays as a P1 option.

| Phase | What | Effort |
|---|---|---|
| P0 (before the first Indian customer) | Play Billing in the TWA, server-side verification and RTDN, India entitlements, Stripe hidden for India, INR pricing and corrected floor, India reach estimate, per-shop Google Ads onboarding, blocked-category filter, copy and terms, DPDP basics, Hindi UI, public India mode, tests | **about 40 working days** of engineering, about 8 calendar weeks for one developer, plus external lead time (adviser sign-off 2-4 weeks, Play review days, Google advertiser verification 5-30 business days per shop) |
| P1 (later) | All-in platform billing in INR, India alternative billing evaluation, web checkout for India (Razorpay or merchant of record), GST invoices for business buyers, Hindi voice-over, more languages, full DPDP tooling, India reach calibration from real campaigns | **about 35 working days** |

Open questions for the owner are in section 12 (each with a recommendation).

---

## 1. Fact check (re-verified 2026-12-23)

Status: VERIFIED = read on an official or primary page; CONFLICTING = sources disagree; UNVERIFIED = not found on a primary page.

| # | Fact | Status | What the source says | Source (date read 2026-12-23) |
|---|---|---|---|---|
| 1 | Play fee on subscriptions is 15% | VERIFIED | "15% for automatically renewing subscription products" in all markets except those on the new structure. The new structure (10% + 5% billing fee for subscriptions) applies to "markets with the new fee structure". A secondary source dates that rollout to the EEA, UK and US from 30 Jun 2026; **no India date was found**. So India is 15% today, and may move to 10%+5% (same 15% total for subscriptions). | https://support.google.com/googleplay/android-developer/answer/112622 |
| 2 | India-specific fee or alternative billing | VERIFIED | "Alternative billing in India": fee reduced by 4% (so 11% on subscriptions, if the 15% rate applies). Needs PCI DSS certification and a way for users to report fraud. Each transaction reported within 24 hours of authorisation, or monthly by the 5th business day if reported manually. Covers subscriptions. API reporting from 14 Nov 2023. | https://support.google.com/googleplay/android-developer/answer/13306652 and answer/112622 |
| 3 | Who collects India GST on Play sales | VERIFIED | Google, "as a marketplace service provider, is responsible for determining, charging and remitting GST on your behalf". On alternative billing Google collects the GST from the developer. The page does not say anything about invoices for business buyers or a GSTIN for developers outside India. | https://support.google.com/product-documentation/answer/15152449 |
| 4 | Play prices in India include GST | VERIFIED (snippet of Play Console help) | "The price for apps and games in Google Play must include all taxes, including GST. Google will pass the total price to you after the transaction fee." Whether the 15% is taken before or after removing GST was not stated: UNVERIFIED. The margin table shows both. | https://support.google.com/googleplay/android-developer/answer/138000 (search snippet) |
| 5 | Payout currency | VERIFIED | Payouts are in USD; buyer-currency sales are converted at the time of order. The size of Google's FX spread was not found on an official page (a third-party blog says 1-2% over mid-market: UNVERIFIED, modelled at 1.5%). | https://support.google.com/googleplay/android-developer/answer/1169947 |
| 6 | RBI e-mandate thresholds | VERIFIED for 15,000 | RBI "Digital Payments, E-mandate Framework, 2026" (direction dated 21 Apr 2026): recurring transactions may be authorised without additional factor of authentication (AFA) **up to Rs 15,000 per transaction**; insurance premium, mutual fund subscriptions and credit card bills up to Rs 1,00,000; issuer must notify the customer at least 24 hours before each debit. | https://rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=13374 |
| 6b | The older Rs 5,000 figure | CONFLICTING | Appears in 2021 Play-era material (RevenueCat, Inc42; "auto-renewing subscriptions at or above Rs 5,000 become non-renewing"). Google's own Ads help page now says the India postpay limit is Rs 15,000 (answer/10557975). The RBI 2026 framework does not mention 5,000. Treat Rs 5,000 as historic; **keep every plan well under Rs 5,000 anyway**, which costs nothing here. | https://www.revenuecat.com/blog/engineering/indias-new-subscription-rules ; https://support.google.com/google-ads/answer/10557975 |
| 6c | What applies to UPI AutoPay on Play | UNVERIFIED | Google added UPI AutoPay for Play subscriptions (blog). Google Pay help says recurring UPI payments above Rs 15,000 need a UPI PIN each time. No Play developer page stating a cap for UPI AutoPay was found. | https://blog.google/intl/en-in/products/platforms/now-pay-for-subscriptions-via-upi-on-google-play/ |
| 7 | Play subscription price rules and INR price points | UNVERIFIED | The Play Console help page for base-plan pricing could not be retrieved. Owner or developer must read the Console price-point screen during product setup and record the allowed INR values and price-change rules here. | n/a |
| 8 | Play Billing required for in-app sale, no steering | VERIFIED | In-app purchases of "subscriptions, app functionality or content, and cloud software or services" must use Play Billing. Apps may not lead users to another payment method "in store listings, in-app promotions, webviews, buttons, links, messaging, ads, and sign-up or account flows". No exemption for a service that is delivered outside the app. Alternative billing and external-link programs exist only in enrolled countries (India alternative billing exists, row 2). | https://support.google.com/googleplay/android-developer/answer/9858738 |
| 9 | Play Billing in a TWA | VERIFIED | Bubblewrap `features.playBilling.enabled: true` then `bubblewrap update` and `build`; Digital Goods API (`getDigitalGoodsService("https://play.google.com/billing")`) plus Payment Request API; Chrome 101+; subscriptions supported; the product list is NOT available through the web API (use the Play Developer API); purchases not acknowledged within 3 days are refunded; test from a Play install with licence testers. | https://developer.chrome.com/docs/android/trusted-web-activity/receive-payments-play-billing |
| 10 | Google Ads minimum for Demand Gen | VERIFIED (USD), UNVERIFIED (INR) | Google Ads API enforces "a minimum daily budget of 5 USD, or the equivalent in local currency, for all Demand Gen campaigns" from 1 Apr 2026 (announced 27 Feb 2026); error `BUDGET_BELOW_DAILY_MINIMUM` with `budget_per_day_minimum_error_details`. No official INR amount. The code already maps Google's own figure back at launch. Existing campaigns below the floor keep serving. | https://developers.google.com/ads/blog/posts/2026/02/minimum-budget-requirement-for-demand |
| 10b | "Recommended" daily budget | CONFLICTING | A trade-press item reports a Google ads-product statement of about US$100 a day as best practice for Demand Gen. That is guidance, not a rule, and no INR guidance was found. Do not use it for pricing. | https://ppc.land/google-pm-calls-100-a-day-the-floor-for-a-demand-gen-campaign/ |
| 11 | YouTube/Shorts availability and CPM/CPV in India | CONFLICTING | Demand Gen serves YouTube in-stream, in-feed and Shorts (repo CLAUDE.md, Google docs). The only India cost figures are third-party blogs: CPV about Rs 0.5-3 (typical Rs 2), Shorts CPM about Rs 350-450, bumper CPM Rs 250-400. Our code assumes CPM Rs 80-150. These differ by a factor of 3-5, so the on-screen "times shown" would be overstated by that much. No Google primary source. See section 4. | https://megadigital.ai/en/blog/youtube-ads-cost-in-india/ ; https://upgrowth.in/youtube-cpm-in-india-complete-guide/ |
| 12 | Can Google Ads India take the LLC's USD card for an INR sub-account | UNVERIFIED | Google: "Some payment methods can't be used with currencies other than your country's official currency", and the account currency "cannot be changed" once created. Nothing found that says a US payments profile may pay an INR account or the reverse. Mercury charges 3% on non-USD card transactions (VERIFIED). **Treat as an open hard blocker for the all-in model**; it needs a test, see section 6. | https://support.google.com/google-ads/answer/2375433 ; https://support.mercury.com/hc/en-us/articles/32529650270484 |
| 12b | Can a USD sub-account run ads that target India | UNVERIFIED but very likely | Account currency is a billing property, not a targeting property. Test with a `validateOnly` mutate on a real account before relying on it. This would let the all-in model reuse the existing USD cards. | n/a |
| 12c | Google Ads GST in India | VERIFIED for India-billed | Google charges 18% GST (CGST+SGST in the bill-to state, otherwise IGST) on invoices to India billing addresses; GSTIN is requested for business accounts. Treatment of a USD account billed by a non-India Google entity: UNVERIFIED. | https://support.google.com/paymentscenter/answer/7398224 |
| 13 | Agency / per-client verification | VERIFIED | Managers must answer Yes to "Is your organization an agency?". For verified agency accounts "your client's payment profile will be used" and disclosures read "Ads funded by (payment profile name)". Clients may need a registration document and a photo ID of an authorised representative. Review "up to 5 business days", rarely up to 30; the account is paused if verification is not completed by the deadline. How Google treats "the manager's payments profile pays for the client's ads" is not stated: UNVERIFIED. | https://support.google.com/adspolicy/answer/15577076 |
| 14 | India financial-services verification | VERIFIED | Two steps: third-party verification code from G2, then application to Google; regulator registration must match. Government entities skip G2. | https://support.google.com/adspolicy/answer/12390454 |
| 15 | Online Gaming Act 2025 penalties | VERIFIED (secondary) | Section 6 bans advertising of online money games (and "making" of the advertisement per desk research); summary of s.9(2) gives up to 2 years and/or Rs 50 lakh; offering a money game (s.5/9(1)) up to 3 years and/or Rs 1 crore. The official PDF redirected and could not be read, so statute wording is UNVERIFIED. One report says the Act is in force from 1 May 2026 (commencement date UNVERIFIED). | https://prsindia.org/billtrack/prs-products/prs-bill-summary-1755751535 ; https://www.mondaq.com/india/gaming/1670332/online-gaming-and-betting-india-responds-the-promotion-and-regulation-of-online-gaming-act-2025 |
| 16 | RERA ad rule | UNVERIFIED (desk source only) | Desk research cites a state regulator's advertising guidelines requiring the registration number and the regulator website in property ads. Not re-fetched. | https://rera.ap.gov.in/RERA/Views/AdvertisementGuidelines.aspx |
| 16b | Drugs and Magic Remedies Act penalties | UNVERIFIED | Act exists (No. 21 of 1954); penalty text (section 7) could not be read. Only the rule "no cure / treatment claims" is used here. | https://www.indiacode.nic.in/handle/123456789/1412 |
| 17 | DPDP timeline | VERIFIED (secondary, several law-firm and press sources agree) | Rules notified 13 Nov 2025. Board provisions immediately; consent-manager rule about 12 months (sources say 13 or 14 Nov 2026); main duties (notice, consent, breach reporting, grievance) about 18 months, **13 May 2027**. | https://yourstory.com/2025/11/digital-personal-data-protection-dpdp-rules-2025-rollout-over-18-months |
| 18 | FX rate | CONFLICTING | Most recent dated quote found: about Rs 94.1 per US$ on 21 Oct 2026 (OFX); other 2026 quotes Rs 94.7-96.5. The India pilot doc's "Rs 400+ for $5" assumes about Rs 80. **This plan uses Rs 94 per US$**; at Rs 90 or Rs 98 the monthly all-in break-even moves by about Rs +/-200. Owner should refresh the rate before pricing. | https://www.ofx.com/en-us/exchange-rates/inr/ |
| 19 | Mercury card FX fee | VERIFIED | 3% on non-USD transactions on business debit and virtual cards. | https://support.mercury.com/hc/en-us/articles/32529650270484 |

Corrections to the example numbers:
- Price Rs 1,499 includes GST; AdVault's share starts from about Rs 1,270, not Rs 1,499.
- Rs 900 ad budget a month is not launchable; the floor is about Rs 470/day (UNVERIFIED INR figure), practical minimum about Rs 3,300 a month.
- Pilot floor Rs 150/day and plan floor Rs 100/day are wrong at the current rate and must be replaced by the figure from a `validateOnly` call (section 7).
- CPM assumptions in `estimateReach` (Rs 80-150) are probably too low (section 4).
- Rs 15,000 is the current RBI limit; Rs 5,000 is historic. No plan in this document is near either.

---

## 2. Money flow and margin

Assumptions (all can be changed in one place, see section 7): Rs 94 per US$; render cost one standard ad a month about US$2.78 (Gemini Omni on Google Vertex at 720p, no credits: `advault_cost_plan`, so about Rs 260; far less while credits last); support Rs 100 a shop a month (guess); Play fee 15% taken after removing 18% GST (UNVERIFIED; the "fee on gross" variant is shown too); Play payout FX 1.5% (UNVERIFIED); Mercury 3% on non-USD card spend (VERIFIED).

| Scenario | Shop pays Play (incl. GST) | Ex-GST | Play fee | Net to LLC | Payout FX | Ad budget to Google | Mercury FX | Render | Support | **Margin / month** |
|---|---|---|---|---|---|---|---|---|---|---|
| A. Owner's example, as written | 1,499 | 1,270 | 191 | 1,080 | 16 | 900 | 27 | 260 | 100 | **-223** (example said +374) |
| A'. Same but USD sub-account (no Mercury FX) | 1,499 | 1,270 | 191 | 1,080 | 16 | 900 | 0 | 260 | 100 | **-196** |
| B1. All-in, feasible budget (~US$35 = 3,290) | 4,799 | 4,067 | 610 | 3,457 | 52 | 3,290 | 99 | 260 | 100 | **-344** |
| B2. All-in, break-even | **5,299** | 4,491 | 674 | 3,817 | 57 | 3,290 | 99 | 260 | 100 | **+11** |
| B3. All-in, small profit | 5,499 | 4,660 | 699 | 3,961 | 59 | 3,290 | 99 | 260 | 100 | +153 |
| C1. **Fee only, shop pays Google (recommended)** | 1,499 | 1,270 | 191 | 1,080 | 16 | 0 | 0 | 260 | 100 | **+704** |
| C2. Fee only, lower price | 999 | 847 | 127 | 720 | 11 | 0 | 0 | 260 | 100 | **+349** |
| C1 variant, Play fee on gross price | 1,499 | 1,270 | 225 | 1,045 | 16 | 0 | 0 | 260 | 100 | +670 |

All in rupees per shop per month. Rows B add cash-flow float: the LLC pays Google about 30 days before Play pays out (payout timing: UNVERIFIED), about one month of ad budget per shop.

What the shop pays in total:
- All-in (B2): Rs 5,299 a month, one payment, one bill.
- Fee only (C1): Rs 1,499 to Google Play, plus Rs 3,290 of budget plus 18% GST on it (Google India invoice, UNVERIFIED for a new India account) = about Rs 3,880 to Google, so about Rs 5,380 in total. Roughly the same to the shop.

Why C beats B for launchability: the budget never passes through Play, so it is not taxed 15% and 18% (a 28% leak on the pass-through part); no INR/USD billing blocker; no LLC float; no wallet or auto-pause exposure (the wallet and `spendSync` exist to bound that exposure and are not needed); the shop is its own Google payer, so the advertiser verification is the shop's own.

Cost of C: the shop must finish Google's payment setup in their own account (UPI or card), which is a real drop-off risk with small shops (unquantified: pilot to measure). Mitigation: guided Hindi/English steps in the app, pre-filled account link, and the `in-offer` plan (Rs 999, videos only, no Google at all) as the entry product.

---

## 3. What the India pilot already covers (main, 2026-12-16)

Source: `docs/india-pilot.md`, `api/src/lib/india/*`, `web/src/app/in/*`, migration 0058 (`users.region`, voice fields; the pilot doc calls it 0058, the task brief says 0059_india_region: confirm the number in `api/drizzle` before writing the next migration).

| Need | Already there | Gap for launch |
|---|---|---|
| Region on account | `users.region` US/IN, fixed at signup, `GET /auth/me` returns it | Public signup as IN is refused (`india_pilot_not_open`); needs a public mode |
| Gate | `INDIA_PILOT_MODE=off|admin`, API authoritative, web build prefilter | Add `public` mode (server-rendered hreflang and sitemap, no admin-only cookie) |
| INR budgets | `lib/india/budget.ts`, INR forced, floor Rs 150 / ceiling Rs 5,000 per day | **Floor is too low**, replace with Google's figure (section 7) |
| Billing | IN accounts offered only `customer` billing; `assertAdvaultMayCharge` before every provider call; source-scan test | Must allow the Play provider only, keep Stripe blocked for IN |
| Geo | PIN, city, radius plan; `resolveZipCriteria("IN")` | Verify PIN targeting on a real INR account |
| Web | `/in/` landing and pricing (draft), `/in/privacy`, `/in/terms` (drafts), `/in/signup`, banner, footer toggle, `/region-hint` | Copy review by adviser; Hindi |
| Ad schedule time zone | Asia/Kolkata default for India accounts (`defaultTimeZone(INR)`), reports note the account zone | Confirm reports page shows IST everywhere |
| End card | Shop's own `+91` number, never an AdVault number | Fine |
| Voice | Hindi/Telugu draft scripts, no audio, render worker skips voice | Needs spend approval and native review (P1) |
| Pricing table | `in-offer` Rs 999 (3 videos, no ads), `in-managed` Rs 1,499 fee | Prices are GST-inclusive Play prices; confirm |
| Account deletion, compliance ticks, claim rules, takedown | Exist for all regions | Add India categories and phrases |

---

## 4. India "estimated times shown" formula (new; do not reuse the US 6,000-11,500)

Today `estimateReach()` divides budget by a CPM range (INR Rs 80-150 CPM; USD $3-6) and rounds to 500, and the web copy in `web/src/lib/budget.ts` mirrors it. The Rs 80-150 range is not backed by any source (Fact check row 11 shows third-party figures 3-5 times higher).

Proposed formula, labelled "estimated", never a promise:

```
timesShownLow  = round500( budgetPerPeriod / cpmHigh * 1000 )
timesShownHigh = round500( budgetPerPeriod / cpmLow  * 1000 )
cpmLow, cpmHigh = per (city tier, format) P25 and P75 of measured CPM, never a guess
shown as "about X to Y times shown, an estimate"
```

Where the CPM numbers come from, in order of preference:
1. **Google Ads Reach Planner** (UI) or the `ReachPlanService` in the API (read-only, no spend): forecast impressions and cost for YouTube formats by location, currency and budget. Whether it forecasts Demand Gen specifically is UNVERIFIED; it forecasts YouTube video products, which is the nearest proxy.
2. Our own measured `campaign_daily_metrics` from the first 5-10 Indian campaigns (cost micros / impressions), replacing the Reach Planner figures as soon as there are 1,000+ impressions per city tier.
3. Keyword Planner is **search** forecasting; it does not forecast YouTube/Shorts impressions, so it is not the right tool here (stating this so nobody pulls the wrong numbers). It may help only to choose which keywords/interests to avoid.

**What the owner must pull (read-only; no spend):** in Google Ads (the manager account), Planning > Reach Planner, currency INR, for each combination:
- Locations: Delhi NCR, Mumbai, Bengaluru, Hyderabad, Chennai, Pune, Ahmedabad, Jaipur, Lucknow, and one tier-3 town; plus a 5 km and 10 km radius around one city centre if the tool allows.
- Daily budgets: Rs 470 (the likely floor), 500, 1,000, 2,000.
- Formats: Shorts, in-feed, in-stream (skippable).
- Languages: Hindi, English, Telugu.
- Export: forecast impressions, reach, average CPM and CPV for each row (CSV or screenshot) into the advault-marketing folder. Record the date: forecasts change.

Until those exist, show **no number**: "Times shown depends on your area; we will show an estimate once your area is chosen" is honest. The US table must stay region-gated (`if region === "IN"` use the India table).

Files: `api/src/lib/pricing/index.ts` (`CPM_MINOR.INR`), `api/src/lib/wallet/topupEstimate.ts`, `web/src/lib/budget.ts` (`CPM_CENTS`, kept word for word with the API by the existing mirror test), `web/src/components/CostSimulator.tsx`, `web/src/app/in/page.tsx`.

---

## 5. Play Billing in the TWA (item a)

### 5.1 Products and base plans
- Create in Play Console (organisation account for 3PandaLabs LLC): subscription **`advault_in_offer`** (base plan monthly Rs 999) and **`advault_in_managed`** (monthly Rs 1,499). Prices are GST-inclusive; pick Rs x99 style points that the Console allows (Fact check row 7). Keep every price under Rs 5,000 and far under Rs 15,000.
- Only India (INR) is activated for these products. US region stays on Stripe/web (unchanged).
- Backwards-compatible product IDs: never reuse or edit an ID after launch; new tiers are new IDs.
- Free trial and intro price: **do not use at launch** (more RBI/UPI edge cases, fewer disputes). Decision for the owner (section 12).
- Configure grace period (suggested 7 days) and account hold (suggested 30 days); verify what the Console allows and write the final numbers into the runbook.

### 5.2 Client (web inside the TWA)
- `android/twa-manifest.json`: `features.playBilling.enabled = true`, bump `appVersionCode`/`appVersionName` in the manifest and `app/build.gradle` together; rebuild the AAB per `infra/play-store/README.md`; upload to closed testing first.
- New `web/src/lib/playBilling.ts`: feature-detect `getDigitalGoodsService`, `getDetails()` for the localised price, `PaymentRequest` with method `https://play.google.com/billing`, then POST the purchase token to the API. Never show a Play price that was not read from `getDetails()`.
- Detection reuses `detectAndroidApp()` in `web/src/lib/appPayments.ts`.

### 5.3 Play policy rule: no steering to web payment
For IN accounts inside the app:
- Show only the Play paywall. Remove every Stripe/checkout button, link and text that points to the website for payment, including FAQ and panda-helper answers, emails linked from the app, and the "Pay on the website" notice (`APP_PAYMENTS_MESSAGE`) which is US-only copy.
- Implementation: extend `useInAndroidApp()` branches marked `TODO(play-billing)` (about 20 files found by `grep -rn play-billing web/src`) so that for region IN they render the Play paywall, for US they keep the web-only notice.
- On the website (not in the app) an India user sees "Subscribe in the AdVault Android app" with a Play Store link (no payment is taken on the web in P0). A link to Play is allowed.
- Store listing text for India must not mention web payment either (`infra/play-store/listing.md` currently says the app sells nothing: rewrite that line, and the Payments and Data safety declarations in Console).

### 5.4 Server (API)
- New table `play_subscriptions` (migration, idempotent): `purchase_token` unique, `user_id`, `product_id`, `state` (active, grace, on_hold, paused, cancelled, expired, revoked), `expires_at`, `auto_renewing`, `acknowledged_at`, raw order id, timestamps. Personal-data note: purchase tokens must be deleted or anonymised on account deletion (`lib/accountDeletion.ts`).
- Verification: Google Play Developer API (`purchases.subscriptionsv2.get`) with a service account that has "View financial data / manage orders" permission in Play Console. Credentials only in Coolify env, never in the repo (`GOOGLE_PLAY_SA_KEY_B64`, `PLAY_PACKAGE_NAME`).
- Purchase flow: authenticated `POST /billing/play/purchase {purchaseToken, productId}` verifies with Google, checks package and product, checks the token is not linked to another user, **acknowledges** it within 3 days, stores state, grants the entitlement. Linking is by the logged-in session; the web Digital Goods API does not give a reliable obfuscated account id (UNVERIFIED), so do not depend on one.
- **Real-time developer notifications (RTDN)**: Pub/Sub topic with a push subscription to `POST /webhooks/play` (OIDC-token verified), handling renewed, recovered, in grace, on hold, cancelled, expired, revoked, refunded, price change confirmed. Every notification re-reads the subscription from the API (never trust the message body). Plus a sweep every 10 minutes to repair missed notifications, like `planBilling`.
- Entitlements: map `active`/`grace` to "plan runs" (`planAllowsRunningFor`); `on_hold`/`expired`/`revoked` to "plan stopped" (existing sync pauses ads; ads already paid at Google by the shop continue to be paused through the same path). Cancellation stops at period end, as Stripe `cancel_at_period_end` does now.
- Revenue ledger: keep "every rupee of platform revenue is a `fee` ledger row". A Play payment records a `fee` row with the **net** amount (after GST and Play's cut) when Google reports it, plus a separate `play_gross_minor` for reporting. `feeFunding()` must treat provider `play` as external funding (no wallet credit).
- India charge guard: `assertAdvaultMayCharge` currently refuses every IN charge. Change the rule to "IN may be charged only through provider `play`", keep the source-scan test, and add a test that no Stripe provider can be reached for IN.
- Admin: Play subscriptions table in the admin site (counts in `/metrics`: `playActiveSubscribers`, `playOnHold`, `playGrace`, `playRevoked`). Update the admin flow diagram per repo convention.
- Reports: Play's monthly financial reports are the source of truth for payouts, not our ledger.

### 5.5 Cancellation, refunds, grace
- In-app "Manage subscription" opens Play's own subscription page (`https://play.google.com/store/account/subscriptions?package=com.threepandalabs.advault&sku=<id>`), which is Play's, so allowed. Copy states plainly: how to cancel in two taps, when it ends, what happens to the live ad (keeps running until period end).
- Refunds are Play's to grant; our API reacts to `revoked`. Terms must say that (section 8).
- On hold: show a banner "payment problem, update your payment method in Google Play" and pause new ads, never delete anything.

### 5.6 Is India user-choice / alternative billing worth it later?
Fee reduced by 4 points (15% to 11% on subscriptions; about Rs 60 a month on a Rs 1,499 plan, about Rs 215 a month on Rs 5,299) in return for PCI DSS certification, our own payment processor (UPI AutoPay mandate handling, RBI e-mandate rules, 24h pre-debit notices), 24-hour transaction reporting, and a GST collection arrangement with Google (Fact check rows 2, 3). **Not worth it at launch**; reconsider above roughly 1,000 paying India shops (savings about Rs 60,000 a month against the compliance cost). Also watch the pending Supreme Court appeal on Play billing (desk research row 1).

---

## 6. Pricing and tiers in INR (item b)

At Rs 94 per US$, GST-inclusive Play prices, shop pays Google directly for ads.

| Tier | Play price / month | What | Margin (section 2) | Notes |
|---|---|---|---|---|
| Offer videos (`in-offer`) | Rs 999 | 3 fresh videos a month, no Google Ads | about +Rs 350 (render cost 3x if 3 ads: re-check) | Entry product; no Google, no verification, quickest to launch |
| Managed ads (`in-managed`) | Rs 1,499 | 2 creatives, we set up and run their Google campaign; shop pays Google | about +Rs 700 | Needs shop's Google payment setup |
| Ad budget (paid by the shop to Google) | from about Rs 3,300 a month (about 2 days a week at the Rs 470 floor; to be confirmed by `validateOnly`) plus 18% GST by Google | | not ours | Copy must say "about Rs 3,300 and up", never "from Rs 900" |

Render cost for the Rs 999 plan: three videos a month could be 3 x US$2.78 = about Rs 785; that would make the Rs 999 plan lose money without credits. Owner decision: keep Rs 999 only while credits or Omni routing keep cost low, or price it at about Rs 1,299, or reduce to one video. Margin accepted near zero, but not negative on this tier without a decision.

If the all-in model (P1) is chosen: Rs 5,299 for "ads included" (budget about Rs 3,290), Rs 7,999 for a larger budget; round to a price point Play allows. Never show it as "Rs 1,499".

---

## 7. Google Ads per shop (item c) and what must change for INR

### 7.1 Facts about our own account
- Manager account 641-518-4348. Child "AdVault, AV-FCQP" (233-893-8074) is our own advertising: agency question answered **Yes** on 29 Nov; who-pays answered "3PANDALABS LLC" on 23 Dec; disclosure reads "Ads funded by 3PANDALABS LLC". Done; nothing to do for our own account.
- Each customer sub-account answers its own verification: **legal name of the shop** under "Another organization's legal name", and **its own who-pays answer** (the shop for fee-only/customer billing; our entity only in the all-in model, and that combination is UNVERIFIED, Fact check row 13).

### 7.2 Onboarding fields (collected in the app, shown to the shop as "needed by Google")
- Shop legal name exactly as on its registration (proprietorship name, firm or company).
- Business type (proprietorship, partnership, company, trust), trade name.
- Business category (feeds the blocked-category filter, section 8).
- Owner's mobile (+91) and email for Google's verification contact.
- GSTIN (optional; used only if Google asks; do not store PAN or ID documents).
- Registered shop address is Google's field, entered in Google's UI by the shop; we do not collect a postal address from the shop for ourselves.
- Documents Google may ask for (registration certificate, photo ID of an authorised representative) are uploaded **by the shop to Google directly**, never to AdVault (DPDP data minimisation, nothing for us to leak).
- Verification state: no API to poll it is documented (UNVERIFIED); show an admin-set status "waiting for shop", "submitted", "approved", "refused" and block Launch until approved; no self-reported "done" button for the customer (existing rule in CLAUDE.md for billing).
- Finance customers: blocked by default. Allowed only after the shop shows Google's India financial-services verification (G2 code and approval); until then refused (section 8).

### 7.3 Account creation path
- The manager account cannot create accounts until a linked account has spent over US$1,000 (`CREATION_DENIED_INELIGIBLE_MCC`, `infra/managed-billing.md`). So each Indian shop account is created **by the shop** (their own Google login) or by an operator by hand. Recommended for P0: the shop creates its own account in INR and links it to the manager account or connects via the existing BYO OAuth path (`is_managed=false`, `billing_mode=customer`). This avoids the manual operator step and keeps verification and billing on the shop.
- Currency is immutable at Google: an Indian shop's own account is created in INR by Google's own flow; AdVault must read the real currency from Google before launch (`customer.currency_code`) and never assume.

### 7.4 What must change for INR accounts (the "USD-only" limit)
The limit is in two places: `infra/managed-billing.md` ("USD only; a campaign in another currency is refused", `currency_mismatch` in `routes/launch.ts`) and the platform-billing design (US payments profile, USD Mercury cards in `lib/billing/managedCard.ts`). Child creation in `lib/googleAds/mcc.ts` already accepts a currency (`defaultTimeZone(INR)` = Asia/Kolkata), so INR accounts can be created.

For the **recommended customer-billed** path nothing is blocked: the shop's own payments profile pays in INR. Needed changes: launch must read the account's actual currency and compare with the campaign's, and the min-budget pre-check must use Google's INR figure.

For the **all-in (platform) path** (P1) these must change, and the first one must be tested before any build:
1. **Test**: does Google Ads India accept the LLC's US payments profile and USD card for an INR sub-account, and does it show "Ads funded by 3PANDALABS LLC"? (UNVERIFIED, Fact check row 12.) If not, the all-in model needs an Indian payments profile (an Indian entity), which is out of scope.
2. **Alternative with less risk**: create Indian sub-accounts in **USD** (test row 12b with `validateOnly`), show INR prices in the app, and budget in USD behind the scenes. FX drift between the INR the shop paid and the USD we spend then lands on the LLC.
3. Mercury cards: INR spend on a USD card costs 3% (VERIFIED); `managedCard.ts` must size the card limit in USD with an FX buffer.
4. `routes/launch.ts` `currency_mismatch` and `lib/wallet` (USD-shaped wallet) would need an INR ledger or conversion at top-up. This is why the all-in model costs about 8 days more (P1).
5. Floor: `minDailyBudgetMinorFor` INR must come from a real `validateOnly` call (`budget_per_day_minimum_error_details`), not a constant; keep the constant as fallback but at about Rs 470.

---

## 8. Blocked categories, copy, terms (items d and e)

### 8.1 Hard filter at onboarding AND before the ad goes live
Reuse the pattern of `api/src/lib/metaAds/restricted.ts` (pure, regex over the free-text category plus flags, tested by `restricted.test.ts`) and `lib/compliance/claimRules.ts` (severity `block`/`warn`/`review`). New `api/src/lib/india/restricted.ts`:

| Reason | Action | Basis |
|---|---|---|
| Real-money gaming, betting, fantasy sports for cash, rummy/poker for money, lottery, satta (incl. Hindi/Hinglish words) | **Block** (refuse signup category, campaign create/PATCH, launch, and scan the offer text and script) | Online Gaming Act 2025: ads for money games, up to 2 years and/or Rs 50 lakh (Fact check 15). Also Google policy. |
| Liquor, bars, pubs, wine shops | Block | Google India alcohol restrictions (UNVERIFIED) and state laws; local-law advice needed |
| Tobacco, vapes, gutka, pan masala | Block | |
| Cure and medical claims ("cures", "guaranteed result", disease names, miracle, ilaj) | Block the claim; clinics only with the claim filter and `review` | Drugs and Magic Remedies Act (UNVERIFIED penalties) |
| Loans, insurance, investing, crypto, forex, "earn money" schemes | Block unless the shop shows Google's financial-services verification (G2) | Fact check 14 |
| Property (real estate agents, builders) | Allowed only with required fields: **RERA registration number** and the **regulator website** (stored, shown on the end card and description); refuse launch if missing | RERA advertising rule (UNVERIFIED, adviser to confirm) |
| Adult, weapons, MLM, employment/recruitment, politics | Block (same list as Meta v1) | |

Points where it runs: signup (business category), `POST/PATCH /campaigns`, `PUT /campaigns/:id/offer`, script generation (`reevaluateCompliance`), launch (`routes/launch.ts`, final check), and a periodic re-check of live ads (renderer sweep) that can take down through the existing `takedown` path. Existing US housing logic (`lib/audience/policy.ts`) is US Fair Housing and must not be applied to India property ads.
Hard rule: when in doubt the ad is **not** made; admin review queue exists (`/dashboard/admin/reports`).

### 8.2 Copy that is false in India
"Every dollar of your ad budget goes to Google" is untrue if the shop pays through Play (15% fee, 18% GST) and wrong for rupees. In the customer-billed model the statement "your ad budget is paid by you directly to Google" is true, but "every dollar" and "$" are still wrong in India.

Places found by grep (13 sites; all region-gate or re-word, do not delete the US copy):

| File | Line / text |
|---|---|
| `web/src/app/page.tsx` | 304, "Every dollar of your ad budget goes to Google." |
| `web/src/app/terms/page.tsx` | 163, same sentence |
| `web/src/components/PlanPriceLines.tsx` | 69 ("100% to Google") and 78 ("Every dollar of your ad budget goes to Google...") |
| `web/src/lib/help/faq.ts` | 21 ("Every dollar...") |
| `web/src/lib/help/topics.ts` | 75 ("Every dollar of ad budget goes to Google.") |
| `web/src/components/CostSimulator.tsx` | 182 ("100% to Google") |
| `web/src/components/MonthlyBudgetCard.tsx` | 100 ("100% of it goes to Google") |
| `web/src/app/dashboard/subscription/page.tsx` | 211 ("100% to Google") |
| `web/src/app/dashboard/refer/page.tsx` | 98 (US referral wording) |
| `web/src/app/referral-terms/page.tsx` | 27, 59 (true as written, but says USD only: check India) |
| `api/src/lib/subscriptions/providers/stripe.ts` | 122 (Stripe product name, US only, no change) |
| `api/src/lib/pricing/index.ts` | 193 (comment) |
| `CLAUDE.md` | 938 (documents the sentence; update the docs section) |
| `web/src/app/dashboard/wallet/page.tsx` | 116 ("Every dollar in and out shows up here": harmless, but "dollar" in IN) |

Single source for the India text: a constant in `web/src/lib/india.ts`; US strings keep their current constants. `node scripts/help-check.mjs` must still pass.

### 8.3 India terms (draft for an Indian adviser; `/in/terms` exists as a draft)
- Plain-language price: "Rs 1,499 a month including GST, billed by Google Play. Ad spend is paid by you to Google separately, about Rs 3,300 and up, plus GST."
- Auto-renewal and cancellation: how it renews, the price, the date, how to cancel in two taps (Play subscriptions page), no hidden steps (CCPA dark-pattern guidelines, "subscription trap": desk research row 7b). Refunds follow Play's policy.
- Small shops are treated as consumers: no waivers of statutory rights, plain English and Hindi.
- Customer warrants it owns or has rights to photos, logos and music, has consent from people shown, that claims are true and lawful; **indemnifies** AdVault (existing attestation ticks in `lib/compliance` apply; add India wording and bump `ATTESTATION_VERSION` and `TERMS_VERSION`).
- AdVault may refuse, edit, pause or remove any ad (takedown exists); category list published.
- Honest fee disclosure: what AdVault earns, what Google earns, what Play takes; no "100% to Google" claim.
- Customer videos stay **UNLISTED** on the org channel (existing behaviour; keep).
- Contact only "AdVault by 3PandaLabs", 3pandas@3pandalabs.com, +1 (332) 316-8453; no postal address; if Indian law demands a grievance officer address or nodal officer, that is an adviser item (section 10), not something to invent.

### 8.4 DPDP (main duties from about 13 May 2027)
Privacy notice at collection (what, why, who: Google, Anthropic, fal, Cloudflare, SiteVault...), explicit consent record per purpose (store: purpose, text version, time, region; append-only like `terms_acceptances`), a way to withdraw consent and erase data (account deletion exists, anonymises), a published contact for questions and a grievance process (reply within 90 days per desk research), breach runbook (notify the Board and affected people, 72 hours for details per desk research), children's data not collected. Customer photos can include people: consent attestation exists. India representative not required: UNVERIFIED.
Effort P0: notice, consent checkbox and record, contact line (2.5 days); P1: breach runbook automation, erasure tooling, retention table review (4 days).

---

## 9. Localisation (item f)

Already done by the pilot: INR formatting (`inr()`), Indian phone validation (+91, 6-9 and 9 digits), IST default time zone for ad schedules, `en-IN` hreflang, Hindi/Telugu language fields (no audio).
To do: Hindi UI strings (dashboard, onboarding, paywall, terms summary) behind a minimal i18n layer (no framework: a `strings.ts` per locale, language switch stored on `users`), English remains default; reports and results in IST everywhere (`campaign_daily_metrics` dates are in the account time zone; show "IST"); Indian number grouping (lakh/crore) in `inr()`; right-to-left not needed. Hindi store listing text and screenshots in Play Console (owner action). Native review of every Hindi string before launch.

---

## 10. Open legal items for an Indian adviser (do not solve in code)

1. GST: whether Play issues a GST invoice for business buyers (input tax credit) and with what GSTIN; whether AdVault needs anything beyond what Play remits (Fact check 3).
2. US-India tax treaty protection for a US LLC (pass-through): US tax residency certificate (TRC), Form 10F, permanent establishment risk (no India staff or agent), significant-economic-presence thresholds.
3. E-commerce rules: need for an India-resident nodal or grievance officer (e-commerce rules reach foreign entities that systematically offer to Indian consumers); consumer protection and dark-pattern rules for subscriptions.
4. Trademark: clearance for "AdVault" at IP India and the USPTO. An unrelated company (ADVault, Inc., Texas) holds 2 live US marks (UNVERIFIED current status): file or rename decision before spending on India marketing.
5. Online Gaming Act and advertising-standards rules (ASCI) as applied to ad *makers* (an intermediary that "makes" ads).
6. DPDP: need for an India representative, cross-border transfer rules, children, and consent wording.
7. RERA advertising rule per state, alcohol and tobacco by state, medical advertising rules.
8. Whether the LLC's payer role for ads on an Indian shop's behalf (all-in model) triggers any FEMA or RBI issue (payments to Google by a non-resident for advertising to Indian audiences).

---

## 11. Phased plan, effort, files, risks, dependencies

### P0: must have before the first Indian customer (about 40 working days; superseded by A.6: about 53 with all-in billing)

| # | Item | Days | Files that change (main ones) | Depends on |
|---|---|---|---|---|
| P0-1 | Owner decisions (section 12), Play Console products and declarations, licence testers (owner action) | 1 | Play Console, `infra/play-store/listing.md` | Owner |
| P0-2 | TWA Play Billing (`playBilling` flag, DelegationService, version bump), `web/src/lib/playBilling.ts`, paywall component | 3 | `android/twa-manifest.json`, `android/app/build.gradle`, `web/src/lib/appPayments.ts`, new `web/src/components/PlayPaywall.tsx` | P0-1 |
| P0-3 | API: `play_subscriptions` migration, Play Developer API client, purchase endpoint, acknowledge, RTDN push endpoint plus repair sweep, entitlement mapping, revenue ledger row, account-deletion handling, `/metrics` counts | 6 | new `api/src/lib/play/*`, `api/src/routes/playBilling.ts`, `api/drizzle/00xx`, `lib/subscriptions`, `lib/planBilling`, `lib/accountDeletion.ts`, `routes/metrics.ts`, `api/ROUTES.md` | P0-1 |
| P0-4 | India charge rule: Play only, Stripe/other blocked for IN, tests | 1.5 | `lib/india/policy.ts`, `lib/india/chargeGuard.ts`, `chargeGuard.test.ts` | P0-3 |
| P0-5 | Hide web payment for IN in the app and web fallback ("subscribe in the app"), cancel link, copy audit | 1.5 | the ~20 `play-billing` files in `web/src` | P0-2 |
| P0-6 | INR pricing and corrected floor from `validateOnly`, India reach estimate (waits for owner's Reach Planner pull) | 2 | `lib/pricing/index.ts`, `lib/india/budget.ts`, `web/src/lib/india.ts`, `lib/wallet/topupEstimate.ts`, `web/src/lib/budget.ts` | Section 4 pull; a real INR test account |
| P0-7 | Per-shop Google Ads onboarding: fields, legal name, verification status (admin-set), INR currency read-back, launch gate | 4 | `routes/adAccounts.ts`, `lib/googleAds/mcc.ts`, `routes/launch.ts`, onboarding web pages, migration | Google test account |
| P0-8 | Blocked-category filter plus RERA fields, applied at signup, create, offer, script, launch, sweep; tests | 4 | new `lib/india/restricted.ts`, `lib/compliance/claimRules.ts`, `routes/campaigns.ts`, `routes/launch.ts`, `render/` sweep | None |
| P0-9 | Copy fixes (13 sites), India terms/privacy rewritten for Play and consumer rules, attestation/terms version bump, DPDP notice and consent record | 6 | files in section 8.2, `/in/terms`, `/in/privacy`, `lib/compliance/texts.ts` and its web mirror | Adviser review |
| P0-10 | Hindi UI strings, IST in reports, Indian number grouping | 5 | `web/src/lib/i18n/*`, dashboard pages, `web/src/lib/india.ts` | Native review |
| P0-11 | Public India mode: `INDIA_PILOT_MODE=public`, public IN signup, server-rendered hreflang and sitemap, cookie/privacy line | 2 | `lib/india/env.ts`, `lib/india/policy.ts`, `web/src/app/in/*`, `web/src/app/sitemap.ts`, privacy page | P0-9 |
| P0-12 | Admin: India onboarding queue, Play subscription view, flow-diagram and timeline updates | 2 | admin repo (`3pandalabs/admin`) plus `/admin/*` routes | P0-3, P0-7 |
| P0-13 | Test: licence testers on closed track, RTDN end-to-end, restore after reinstall, on-hold and refund paths, `validateOnly` India launch | 2 | tests under `api/src/routes/*.test.ts` (PGlite, Play stubbed) | all |
| | **Total** | **40** | | |

External lead time (not engineering days): Indian adviser review 2-4 weeks; Play closed-testing and review a few days; Google advertiser verification per shop 5 business days, rarely 30; native Hindi review 1 week.

### P1: later (about 35 days; superseded by A.6: about 24)

| Item | Days |
|---|---|
| All-in platform billing in INR (only if test 12 passes): INR wallet or conversion, Mercury FX buffer, launch/currency rules | 8 |
| Web checkout for India (Razorpay or merchant of record) for shops that never install the app | 6 |
| GST invoices for business buyers (after adviser guidance) | 3 |
| Hindi voice-over (needs spend approval and native review) and Telugu/other languages | 4 |
| DPDP tooling: breach runbook automation, erasure and retention review, consent logs UI | 4 |
| India reach calibration from real campaign data | 2 |
| India alternative billing evaluation (only above about 1,000 paying shops) | 5 |
| Meta (Facebook/Instagram) ads for India shops where the Google Rs 470/day floor is too high (needs separate research; Meta code exists) | 3 |

### Risks
1. **Google floor**: if the INR floor is above Rs 470 a day, the minimum shop spend rises and the whole market-fit shifts (cheap shops cannot afford it). Mitigation: the Rs 999 videos-only tier; the Meta option in P1.
2. **Shop payment friction at Google** (customer-billed path): unmeasured drop-off.
3. **Play policy**: any link or text steering an India in-app user to web payment can get the app suspended, which would also take away the US app. Test by reading every screen in the TWA as an IN user before submission.
4. **Play fee moves** to 10%+5% for India (same total for subscriptions today) or a policy change after the Supreme Court appeal.
5. **FX**: rupee weakening raises our USD costs on the all-in model; irrelevant on the fee-only model except payout.
6. **Legal**: Online Gaming Act criminal exposure for ad makers; keep the filter conservative and refuse when unsure.
7. **Verification stalls**: Google can pause a sub-account if the shop does not finish verification by the deadline.
8. **Support load in Hindi** and RTDN edge cases (family sharing, multiple Google accounts, reinstall).
9. **Trademark** conflict ("AdVault"), unresolved until searched.

### Dependencies
Owner: decisions in section 12, Play Console subscriptions and service-account access, Reach Planner pull, one INR Google Ads test account (read-only/`validateOnly` calls only, no spend), adviser engagement, Hindi reviewer. Engineering: none of the P0 items depend on the Stripe/US code except the shared subscription and ledger modules.

---

## 12. Open questions (batched, each with a recommendation)

1. **Billing model**: all-in (we pay Google, owner's example) or fee-only (shop pays Google directly)? **Recommend fee-only for P0**; all-in is about break-even at Rs 5,299 and has an unverified USD-card/INR-account blocker, fee-only earns about Rs 700 and is already half built.
2. **Entry tier**: launch Rs 999 videos-only first, with managed ads second? **Recommend yes**, but fix the 3-video render cost (price Rs 1,299, one ad a month, or rely on credits) so it is not negative.
3. **Free trial or intro price** on Play in India? **Recommend none at launch.**
4. **Ad-budget floor and wording**: show "about Rs 3,300 a month and up" after a `validateOnly` check? **Recommend yes**, and ask a Google Ads contact once the INR floor is known.
5. **Test Google Ads account in INR** (needs a card; spend only through `validateOnly`): approve creating one under the LLC login? **Recommend yes**, it resolves floors, currency and verification questions.
6. **Hindi first, other languages later**? **Recommend English + Hindi**; Telugu after the first 20 customers.
7. **Where does a web-only India visitor pay in P0?** **Recommend "install the app"**, no web checkout until P1.
8. **Spend decisions to approve (none done):** Play Console service-account setup (free), Pub/Sub topic (negligible), native Hindi review, adviser fees, Hindi voice, Meta research.
9. **Trademark**: search IP India and USPTO now, before any Indian promotion? **Recommend yes**.
10. **Update standing decisions** in memory and the repo CLAUDE.md ("Android payments: website only") to record the AdVault-India exception once this plan is approved. **Recommend yes**, in the same PR as the first build step.

---

## 13. Google Ads sub-account finding (2026-12-25)

Our manager account (MCC) cannot create client sub-accounts via the API yet. A validate-only `CreateCustomerClient` (INR, Asia/Kolkata) returned `CREATION_DENIED_INELIGIBLE_MCC`. This means the manager must first link an account with more than $1,000 lifetime spend and a clean policy history. It applies to any currency and is not a developer-token issue.

The web-UI route needs a card typed by the owner at the payment step and a CAPTCHA. A stray account was auto-created under the wizard.

**Consequence:** per-shop auto-created sub-accounts in the all-in model are blocked until the MCC qualifies.

**Options**
- (a) Fee-only model: the shop pays Google directly in its own account, linked to our MCC.
- (b) Manual operator-created accounts for the first shops.
- (c) Wait for MCC eligibility.

**Recommendation:** (a) or (b) for the first shops.
