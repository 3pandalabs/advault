// node --test scripts/track.test.mjs (npm run test:unit)
// Payload shaping of lib/trackCore.ts: only allow-listed shapes, no free text.
import { test } from "node:test";
import assert from "node:assert/strict";

const t = await import("../src/lib/trackCore.ts");

test("safeToken turns anything odd into a short plain token", () => {
  assert.equal(t.safeToken("invalid_request"), "invalid_request");
  assert.equal(t.safeToken("Joe's Plumbing"), "Joe_s_Plumbing");
  assert.equal(t.safeToken("a".repeat(100)).length, 40);
  assert.equal(t.safeToken(""), "other");
  assert.equal(t.safeToken(42), "other");
  assert.ok(!t.safeToken("a@b.com").includes("@"));
});

test("shapeItem keeps step 1-4 only and shapes props", () => {
  assert.deepEqual(t.shapeItem("wizard_step_view", { step: 2 }), { event: "wizard_step_view", step: 2 });
  assert.deepEqual(t.shapeItem("wizard_step_view", { step: 9 }), { event: "wizard_step_view" });
  assert.deepEqual(t.shapeItem("lookup_result", { props: { found: true } }), { event: "lookup_result", props: { found: true } });
  assert.deepEqual(t.shapeItem("signup_error", { props: { code: "a b@c" } }), { event: "signup_error", props: { code: "a_b_c" } });
  assert.deepEqual(t.shapeItem("landing_view", { props: { x: NaN } }), { event: "landing_view" });
});

test("buildBody caps the batch at 10 and carries only anonId + events", () => {
  const items = Array.from({ length: 14 }, () => t.shapeItem("landing_view"));
  const body = JSON.parse(t.buildBody("11111111-1111-4111-8111-111111111111", items));
  assert.deepEqual(Object.keys(body).sort(), ["anonId", "events"]);
  assert.equal(body.events.length, 10);
});

test("optedOut honours DNT and GPC", () => {
  assert.equal(t.optedOut({ doNotTrack: "1" }), true);
  assert.equal(t.optedOut({ globalPrivacyControl: true }), true);
  assert.equal(t.optedOut({ doNotTrack: "0" }), false);
  assert.equal(t.optedOut(undefined), false);
});
