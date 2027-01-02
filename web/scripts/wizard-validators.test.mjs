// node --test scripts/wizard-validators.test.mjs (npm run test:unit)
// Pure rules of the 4-step new-campaign wizard: step gating, ZIP parsing,
// real-estate facts, budget bounds, and the sessionStorage autosave.
import { test } from "node:test";
import assert from "node:assert/strict";

const v = await import("../src/app/dashboard/campaigns/new/validators.ts");
const p = await import("../src/app/dashboard/campaigns/new/persist.ts");
const badges = await import("../src/lib/categories/badges.ts");

const form = (o = {}) => ({
  name: "Spring push",
  businessName: "Mike's Plumbing",
  landingUrl: "",
  zipInput: "94110",
  radiusMiles: "10",
  dailyBudget: "5",
  realtyType: "listing",
  beds: "",
  baths: "",
  ohDate: "",
  ohStart: "",
  ohEnd: "",
  street: "",
  city: "",
  addressState: "",
  addressZip: "",
  ...o,
});
const biz = (o = {}) => ({
  form: form(),
  category: "Plumbing",
  housing: false,
  addressValid: false,
  realtyValid: true,
  claimBlocked: false,
  ...o,
});

test("parseZipInput: US ZIPs, PINs, invalid, mixed", () => {
  assert.deepEqual(v.parseZipInput("94110, 94103").zipCodes, ["94110", "94103"]);
  assert.equal(v.parseZipInput("94110 560038").mixedCountries, true);
  assert.deepEqual(v.parseZipInput("9411").invalidZips, ["9411"]);
  assert.equal(v.parseZipInput("9411 560038").mixedCountries, false); // invalid wins, no mix flag
  assert.deepEqual(v.parseZipInput("").zipCodes, []);
});

test("business step: required fields, optional website must be http(s)", () => {
  assert.equal(v.canAdvanceFromBusiness(biz()), true);
  assert.equal(v.canAdvanceFromBusiness(biz({ form: form({ name: "  " }) })), false);
  assert.equal(v.canAdvanceFromBusiness(biz({ form: form({ businessName: "" }) })), false);
  assert.equal(v.canAdvanceFromBusiness(biz({ category: "" })), false);
  assert.equal(v.canAdvanceFromBusiness(biz({ form: form({ landingUrl: "mikes.com" }) })), false);
  assert.equal(v.canAdvanceFromBusiness(biz({ form: form({ landingUrl: "https://mikes.com" }) })), true);
  assert.equal(v.canAdvanceFromBusiness(biz({ claimBlocked: true })), false);
});

test("business step: real estate needs a valid address and listing facts", () => {
  const house = { housing: true, category: "Real estate" };
  assert.equal(v.canAdvanceFromBusiness(biz({ ...house, addressValid: false })), false);
  assert.equal(v.canAdvanceFromBusiness(biz({ ...house, addressValid: true, realtyValid: false })), false);
  assert.equal(v.canAdvanceFromBusiness(biz({ ...house, addressValid: true, realtyValid: true })), true);
});

test("isAddressValid", () => {
  const ok = { street: "1 Main", city: "Austin", addressState: "tx", addressZip: "78701" };
  assert.equal(v.isAddressValid(ok), true);
  assert.equal(v.isAddressValid({ ...ok, addressState: "Texas" }), false);
  assert.equal(v.isAddressValid({ ...ok, addressZip: "7870" }), false);
  assert.equal(v.isAddressValid({ ...ok, street: " " }), false);
});

test("realtyFlags: listing, open house all-or-none, sold ignores open house", () => {
  const f = form({ realtyType: "listing", ohDate: "2026-12-30" });
  assert.equal(v.realtyFlags(f, true).ohValid, false);
  assert.equal(v.realtyFlags(form({ ohDate: "2026-12-30", ohStart: "13:00", ohEnd: "16:00" }), true).realtyValid, true);
  assert.equal(v.realtyFlags(form({ ohDate: "2026-12-30", ohStart: "16:00", ohEnd: "13:00" }), true).realtyValid, false);
  const sold = v.realtyFlags(form({ realtyType: "sold", ohDate: "x" }), true);
  assert.equal(sold.isSold, true);
  assert.equal(sold.realtyValid, true);
  assert.equal(v.realtyFlags(form({ beds: "3.5" }), true).bedsValid, false);
  assert.equal(v.realtyFlags(form({ baths: "2.5" }), true).bathsValid, true);
  assert.equal(v.realtyFlags(form({ baths: "2.3" }), true).bathsValid, false);
  // not housing: nothing is a home
  assert.equal(v.realtyFlags(form({ beds: "x" }), false).realtyValid, true);
});

const bounds = { isIndia: false, minCents: 500, maxCents: 50_000, indiaMin: 100, indiaMax: 5_000 };
test("budget bounds: USD $5 minimum, India rupees", () => {
  assert.equal(v.isBudgetOutOfRange(499, bounds), true);
  assert.equal(v.isBudgetOutOfRange(500, bounds), false);
  assert.equal(v.isBudgetOutOfRange(50_000, bounds), false);
  assert.equal(v.isBudgetOutOfRange(50_001, bounds), true);
  assert.equal(v.isBudgetOutOfRange(null, bounds), false);
  const india = { ...bounds, isIndia: true };
  assert.equal(v.isBudgetOutOfRange(9_900, india), true);
  assert.equal(v.isBudgetOutOfRange(10_000, india), false);
  assert.equal(v.isBudgetOutOfRange(500_001, india), true);
});

test("creative step: photos, own video + rights, before/after, extras", () => {
  const base = { useVideo: false, hasVideoFile: false, rightsAttested: false, selectedPhotoCount: 1, beforeAfterReady: true, extrasInvalid: false };
  assert.equal(v.canAdvanceFromCreative(base), true);
  assert.equal(v.canAdvanceFromCreative({ ...base, selectedPhotoCount: 0 }), false);
  assert.equal(v.canAdvanceFromCreative({ ...base, beforeAfterReady: false }), false);
  assert.equal(v.canAdvanceFromCreative({ ...base, extrasInvalid: true }), false);
  const vid = { ...base, useVideo: true, selectedPhotoCount: 0 };
  assert.equal(v.canAdvanceFromCreative(vid), false);
  assert.equal(v.canAdvanceFromCreative({ ...vid, hasVideoFile: true }), false); // rights tick missing
  assert.equal(v.canAdvanceFromCreative({ ...vid, hasVideoFile: true, rightsAttested: true }), true);
});

test("before & after gate", () => {
  assert.equal(v.isBeforeAfterReady({ show: false, hasHalfPair: true, completePairCount: 0, attested: false }), true);
  assert.equal(v.isBeforeAfterReady({ show: true, hasHalfPair: true, completePairCount: 1, attested: true }), false);
  assert.equal(v.isBeforeAfterReady({ show: true, hasHalfPair: false, completePairCount: 1, attested: false }), false);
  assert.equal(v.isBeforeAfterReady({ show: true, hasHalfPair: false, completePairCount: 1, attested: true }), true);
  assert.equal(v.isBeforeAfterReady({ show: true, hasHalfPair: false, completePairCount: 0, attested: false }), true);
});

test("reach step: ZIPs (not for housing), budget range, customer ZIP overflow", () => {
  const ok = { housing: false, zipCodes: ["94110"], invalidZips: [], mixedCountries: false, budgetCents: 500, budgetOutOfRange: false, targetZipsError: null };
  assert.equal(v.canAdvanceFromReach(ok), true);
  assert.equal(v.canAdvanceFromReach({ ...ok, zipCodes: [] }), false);
  assert.equal(v.canAdvanceFromReach({ ...ok, zipCodes: [], housing: true }), true);
  assert.equal(v.canAdvanceFromReach({ ...ok, invalidZips: ["1"] }), false);
  assert.equal(v.canAdvanceFromReach({ ...ok, mixedCountries: true }), false);
  assert.equal(v.canAdvanceFromReach({ ...ok, budgetCents: null }), false);
  assert.equal(v.canAdvanceFromReach({ ...ok, budgetOutOfRange: true }), false);
  assert.equal(v.canAdvanceFromReach({ ...ok, targetZipsError: "x" }), false);
});

test("targetZipsProblem: over 50 or mixed, only when customer ZIPs are added", () => {
  const many = Array.from({ length: 51 }, (_, i) => String(10000 + i));
  assert.equal(v.targetZipsProblem({ addCustomerZips: true, extrasError: false, targetZips: many }), true);
  assert.equal(v.targetZipsProblem({ addCustomerZips: false, extrasError: false, targetZips: many }), false);
  assert.equal(v.targetZipsProblem({ addCustomerZips: true, extrasError: true, targetZips: many }), false);
  assert.equal(v.targetZipsProblem({ addCustomerZips: true, extrasError: false, targetZips: ["94110", "560038"] }), true);
  assert.equal(v.targetZipsProblem({ addCustomerZips: true, extrasError: false, targetZips: ["94110", "94103"] }), false);
});

test("badgeViolation (existing rule the wizard gates on)", () => {
  assert.equal(badges.badgeViolation("plumbing", { ids: [] }, false), null);
  // picking a badge without the "these are true" tick is a violation
  assert.notEqual(badges.badgeViolation("plumbing", { ids: ["licensed_insured"] }, false), null);
  assert.equal(badges.badgeViolation("plumbing", { ids: ["licensed_insured"] }, true), null);
});

// ---- autosave ----
const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, x) => void m.set(k, x), removeItem: (k) => void m.delete(k), m };
};

test("autosave round trip, per account, cleared on finish", () => {
  const s = memory();
  p.saveDraft(s, "u1", { step: 3, form: { name: "A" } });
  assert.deepEqual(p.loadDraft(s, "u1"), { step: 3, form: { name: "A" } });
  assert.equal(p.loadDraft(s, "u2"), null); // another account never sees it
  p.clearDraft(s, "u1");
  assert.equal(p.loadDraft(s, "u1"), null);
});

test("autosave ignores corrupt, wrong-version or blocked storage", () => {
  const s = memory();
  s.setItem(p.draftKey("u1"), "{nope");
  assert.equal(p.loadDraft(s, "u1"), null);
  s.setItem(p.draftKey("u1"), JSON.stringify({ v: 999, draft: { step: 2 } }));
  assert.equal(p.loadDraft(s, "u1"), null);
  s.setItem(p.draftKey("u1"), JSON.stringify({ v: 1, draft: [1] }));
  assert.equal(p.loadDraft(s, "u1"), null);
  assert.equal(p.loadDraft(null, "u1"), null);
  assert.doesNotThrow(() => p.saveDraft(null, "u1", {}));
  const blocked = { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); }, removeItem() { throw new Error("x"); } };
  assert.doesNotThrow(() => p.saveDraft(blocked, "u1", {}));
  assert.equal(p.loadDraft(blocked, "u1"), null);
  assert.doesNotThrow(() => p.clearDraft(blocked, "u1"));
});

test("resumeStep: clamped 1-4; own-video drafts resume no later than step 2", () => {
  assert.equal(p.resumeStep({ step: 3, source: "photos" }), 3);
  assert.equal(p.resumeStep({ step: 9 }), 4);
  assert.equal(p.resumeStep({ step: 0 }), 1);
  assert.equal(p.resumeStep({ step: "2" }), 1);
  assert.equal(p.resumeStep({}), 1);
  assert.equal(p.resumeStep({ step: 4, source: "video" }), 2);
  assert.equal(p.resumeStep({ step: 1, source: "video" }), 1);
});

test("isYoutubeLink: one video or Short, nothing else", () => {
  const id = "vGyGP4iIcho";
  for (const ok of [
    `https://youtu.be/${id}`,
    `https://youtu.be/${id}?si=x`,
    `https://www.youtube.com/watch?v=${id}&t=3s`,
    `https://www.youtube.com/watch?app=desktop&v=${id}`,
    `https://www.youtube.com/shorts/${id}`,
    `youtube.com/live/${id}`,
  ]) assert.equal(v.isYoutubeLink(ok), true, ok);
  for (const bad of ["", id, "https://www.youtube.com/@advaultads", "https://www.youtube.com/playlist?list=PL1", `https://evil.test/youtu.be/${id}`, `https://youtu.be/${id}x`])
    assert.equal(v.isYoutubeLink(bad), false, bad);
});

test("canAdvanceFromReach: a whole country needs no codes, but still a valid budget", () => {
  const reach = { housing: false, zipCodes: [], invalidZips: [], mixedCountries: false, budgetCents: 500, budgetOutOfRange: false, targetZipsError: null };
  assert.equal(v.canAdvanceFromReach(reach), false);
  assert.equal(v.canAdvanceFromReach({ ...reach, wholeCountry: true }), true);
  assert.equal(v.canAdvanceFromReach({ ...reach, wholeCountry: true, budgetCents: null }), false);
});

test("a YouTube-link draft resumes at the video step, where the rights tick is asked again", () => {
  assert.equal(p.resumeStep({ step: 4, source: "youtube" }), 2);
});
