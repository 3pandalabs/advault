import { describe, expect, it } from "vitest";
import { MetaAdsApiError } from "./client.js";
import { fitsCap, headroomCents, pickAccount, type AllocCandidate } from "./accountsPolicy.js";
import { decisionTransition, requestTransition } from "./approval.js";
import { friendlyMetaError } from "./errors.js";
import { buildMetaPlan, buildPrimaryText, leadWithName, metaPlanIssues, type MetaPlanInput } from "./plan.js";
import {
  brandingLineEnabled,
  categoryPolicy,
  detectSpecialCategories,
  metaBudgetLimits,
  metaCallerDecision,
  metaOwnerTier,
} from "./policy.js";
import { metaDisplay, reviewReasonFrom } from "./status.js";

const acct = (id: string, over: Partial<AllocCandidate> = {}): AllocCandidate => ({
  adAccountId: id,
  status: "active",
  capCents: 10000,
  usedCents: 0,
  ...over,
});

describe("allocator", () => {
  it("picks the most headroom", () => {
    const pick = pickAccount([acct("a", { usedCents: 6000 }), acct("b", { usedCents: 1000 }), acct("c", { usedCents: 3000 })], 1500);
    expect(pick?.adAccountId).toBe("b");
  });
  it("never picks paused or disabled accounts, even with the most room", () => {
    expect(pickAccount([acct("a", { status: "paused" }), acct("b", { status: "disabled" })], 100)).toBeNull();
    expect(pickAccount([acct("a", { status: "paused", capCents: 99999 }), acct("b", { capCents: 2000 })], 100)?.adAccountId).toBe("b");
  });
  it("skips accounts the budget does not fit in, and breaks ties by id", () => {
    expect(pickAccount([acct("a", { usedCents: 9500 })], 1000)).toBeNull();
    expect(pickAccount([acct("b"), acct("a")], 1000)?.adAccountId).toBe("a");
    expect(headroomCents(acct("a", { usedCents: 2500 }))).toBe(7500);
    expect(fitsCap({ capCents: 1000, usedCents: 500 }, 500)).toBe(true);
    expect(fitsCap({ capCents: 1000, usedCents: 500 }, 501)).toBe(false);
  });
});

describe("who may use Meta", () => {
  const facts = { role: "advertiser", isInternal: false, testAsCustomer: false, deleted: false };
  it("an ordinary customer is refused in every mode", () => {
    for (const mode of ["off", "admin", "internal"] as const) {
      expect(metaCallerDecision(mode, facts)).toEqual({ allowed: false, admin: false });
    }
    expect(metaCallerDecision("internal", null).allowed).toBe(false);
  });
  it("internal accounts only in internal mode; admins not when testing as a customer", () => {
    const internal = { ...facts, isInternal: true };
    expect(metaCallerDecision("admin", internal).allowed).toBe(false);
    expect(metaCallerDecision("internal", internal)).toEqual({ allowed: true, admin: false });
    expect(metaCallerDecision("internal", { ...internal, deleted: true }).allowed).toBe(false);
    expect(metaCallerDecision("admin", { ...facts, role: "admin" })).toEqual({ allowed: true, admin: true });
    expect(metaCallerDecision("admin", { ...facts, role: "admin", testAsCustomer: true }).allowed).toBe(false);
  });
});

describe("special category policy", () => {
  it("customers get nothing at all", () => {
    expect(categoryPolicy("customer", "Software")).toMatchObject({ ok: false, code: "meta_not_available" });
    expect(categoryPolicy("customer", "Real estate")).toMatchObject({ ok: false });
  });
  it("internal and admin may use housing; credit, jobs and politics are blocked for everyone", () => {
    for (const tier of ["internal", "admin"] as const) {
      expect(categoryPolicy(tier, "Real estate")).toEqual({ ok: true, categories: ["HOUSING"] });
      expect(categoryPolicy(tier, "Software")).toEqual({ ok: true, categories: [] });
      for (const c of ["Payday loans", "Staffing agency", "Political advocacy"]) {
        const p = categoryPolicy(tier, c);
        expect(p).toMatchObject({ ok: false, code: "category_not_available" });
        if (!p.ok) expect(p.detail).toContain("not available yet");
      }
    }
    expect(detectSpecialCategories("Mortgage broker")).toEqual(["HOUSING"]);
    expect(metaOwnerTier({ role: "advertiser", isInternal: false })).toBe("customer");
    expect(metaOwnerTier({ role: "advertiser", isInternal: true })).toBe("internal");
    expect(metaOwnerTier({ role: "admin", isInternal: false })).toBe("admin");
  });
});

describe("budget limits and branding flag", () => {
  it("has safe defaults and reads env", () => {
    expect(metaBudgetLimits({})).toEqual({ minCents: 500, maxCents: 5000 });
    expect(metaBudgetLimits({ META_ADS_MIN_DAILY_BUDGET_CENTS: "200", META_ADS_MAX_DAILY_BUDGET_CENTS: "900" })).toEqual({ minCents: 200, maxCents: 900 });
    expect(metaBudgetLimits({ META_ADS_MAX_DAILY_BUDGET_CENTS: "100" }).maxCents).toBe(500); // never below min
    expect(metaBudgetLimits({ META_ADS_MAX_DAILY_BUDGET_CENTS: "junk" }).maxCents).toBe(5000);
    expect(brandingLineEnabled({})).toBe(true);
    expect(brandingLineEnabled({ META_ADS_BRANDING_LINE: "off" })).toBe(false);
  });
});

describe("approval state machine", () => {
  it("a viewer can send when nothing was sent or after a rejection only", () => {
    expect(requestTransition(null, false)).toEqual({ ok: true, next: "pending_approval" });
    expect(requestTransition("rejected", false)).toEqual({ ok: true, next: "pending_approval" });
    expect(requestTransition("pending_approval", false)).toEqual({ ok: false, error: "already_pending" });
    expect(requestTransition("approved", false)).toEqual({ ok: false, error: "already_approved" });
    expect(requestTransition(null, true)).toEqual({ ok: false, error: "already_on_meta" });
  });
  it("only a pending request can be decided; reject needs a reason", () => {
    expect(decisionTransition("pending_approval", { decision: "approve" })).toEqual({ ok: true, next: "approved", reason: null });
    expect(decisionTransition("pending_approval", { decision: "reject", reason: " too long " })).toEqual({ ok: true, next: "rejected", reason: "too long" });
    expect(decisionTransition("pending_approval", { decision: "reject", reason: "  " })).toEqual({ ok: false, error: "reason_required" });
    expect(decisionTransition(null, { decision: "approve" })).toEqual({ ok: false, error: "not_reviewable" });
    expect(decisionTransition("approved", { decision: "reject", reason: "x" })).toEqual({ ok: false, error: "already_reviewed" });
    expect(decisionTransition("rejected", { decision: "approve" })).toEqual({ ok: false, error: "already_reviewed" });
  });
});

describe("status mapping", () => {
  const base = { approvalStatus: null, approvalReason: null, metaStatus: null, effectiveStatus: null, reviewFeedback: null, metaError: null, accountStatus: null };
  it("before Meta: approval states", () => {
    expect(metaDisplay(base).state).toBe("not_started");
    expect(metaDisplay({ ...base, approvalStatus: "pending_approval" }).state).toBe("pending_approval");
    expect(metaDisplay({ ...base, approvalStatus: "rejected", approvalReason: "Fix the offer" })).toMatchObject({ state: "approval_rejected", reason: "Fix the offer" });
    expect(metaDisplay({ ...base, approvalStatus: "approved" }).state).toBe("approved_setting_up");
  });
  it("on Meta: waiting / live / paused / rejected / account problem", () => {
    const live = { ...base, metaStatus: "live" };
    expect(metaDisplay({ ...live, effectiveStatus: "PENDING_REVIEW" }).state).toBe("waiting_review");
    expect(metaDisplay({ ...live, effectiveStatus: "ACTIVE" }).state).toBe("live");
    expect(metaDisplay({ ...live }).state).toBe("live");
    expect(metaDisplay({ ...live, effectiveStatus: "CAMPAIGN_PAUSED" }).state).toBe("paused");
    expect(metaDisplay({ ...base, metaStatus: "paused" }).state).toBe("paused");
    expect(metaDisplay({ ...live, effectiveStatus: "DISAPPROVED", reviewFeedback: "No before and after photos" })).toMatchObject({ state: "rejected", reason: "No before and after photos" });
    expect(metaDisplay({ ...live, effectiveStatus: "DISAPPROVED" }).reason).toContain("did not approve");
    expect(metaDisplay({ ...live, effectiveStatus: "PENDING_BILLING_INFO" }).state).toBe("account_problem");
    expect(metaDisplay({ ...live, accountStatus: "disabled" }).state).toBe("account_problem");
    expect(metaDisplay({ ...base, metaStatus: "failed", metaError: "x" }).state).toBe("failed");
  });
  it("turns Meta's review feedback into one plain sentence", () => {
    expect(reviewReasonFrom({ global: { "Personal attributes": "..." } }, [{ error_summary: "Policy issue" }])).toBe("Policy issue Personal attributes");
    expect(reviewReasonFrom(undefined, undefined)).toBeNull();
    expect(reviewReasonFrom(null, [{}])).toBeNull();
  });
});

describe("friendly Meta errors", () => {
  const e = (message: string, code?: number) => new MetaAdsApiError(message, 400, code);
  it("maps the common failures", () => {
    expect(friendlyMetaError(e("Invalid OAuth access token.", 190)).kind).toBe("token");
    expect(friendlyMetaError(e("There was a problem with your payment method")).kind).toBe("payment");
    expect(friendlyMetaError(e("Your ad account is disabled")).kind).toBe("account_restricted");
    expect(friendlyMetaError(e("This ad violates our advertising policies")).kind).toBe("policy");
    expect(friendlyMetaError(e("Application request limit reached", 4)).kind).toBe("rate_limit");
    expect(friendlyMetaError(e("Something odd", 1)).kind).toBe("other");
  });
  it("never returns Meta's text", () => {
    const f = friendlyMetaError(e('{"error":{"message":"secret-ish act_999 detail"}}'));
    expect(f.message).not.toContain("act_999");
    expect(f.message).not.toContain("{");
  });
});

describe("creative branding and budget issues in the plan", () => {
  const base: MetaPlanInput = {
    campaignId: "31415eeb-0000-4000-8000-000000000000",
    name: "n",
    businessName: "Joe's Plumbing",
    businessCategory: "Plumbing",
    callToAction: "x",
    landingUrl: "https://j.example",
    targetZipCodes: ["10001"],
    targetAddress: null,
    radiusMiles: 10,
    audienceFilters: null,
    dailyBudgetCents: 1500,
    currencyCode: "USD",
    endsOn: null,
    headline: null,
    message: "Fast fixes all week",
    pageId: "1",
    instagramActorId: null,
    apiVersion: "v21.0",
  };
  it("leads with the business name and appends the AdVault line", () => {
    expect(leadWithName("Fast fixes", "Joe's Plumbing")).toBe("Joe's Plumbing: Fast fixes");
    expect(leadWithName("joe's plumbing is open", "Joe's Plumbing")).toBe("joe's plumbing is open");
    expect(buildPrimaryText(base)).toBe("Joe's Plumbing: Fast fixes all week\n\nAd made with AdVault");
    expect(buildPrimaryText({ ...base, brandingLine: false })).toBe("Joe's Plumbing: Fast fixes all week");
    const long = buildPrimaryText({ ...base, message: "x".repeat(900) });
    expect(long.length).toBe(500);
    expect(long.endsWith("Ad made with AdVault")).toBe(true);
  });
  it("puts it in the creative", () => {
    const v = (buildMetaPlan(base).buildCreative({ videoId: "v", thumbnailUrl: null }).object_story_spec as { video_data: { message: string; title: string } }).video_data;
    expect(v.title).toBe("Joe's Plumbing");
    expect(v.message.startsWith("Joe's Plumbing")).toBe(true);
    expect(v.message).toContain("Ad made with AdVault");
  });
  it("applies budget limits", () => {
    const limits = { minCents: 500, maxCents: 2000 };
    expect(metaPlanIssues({ ...base, budgetLimits: limits, dailyBudgetCents: 400 })).toContain("budget_below_minimum");
    expect(metaPlanIssues({ ...base, budgetLimits: limits, dailyBudgetCents: 2500 })).toContain("budget_above_maximum");
    expect(metaPlanIssues({ ...base, budgetLimits: limits })).toEqual([]);
  });
});
