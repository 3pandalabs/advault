// node scripts/india-check.mjs: pure checks for web/src/lib/india.ts (India pilot step 1).
import assert from "node:assert";

const m = await import("../src/lib/india.ts");

let n = 0;
const eq = (a, b, msg) => {
  assert.deepStrictEqual(a, b, msg);
  n++;
};
eq(m.INDIA_PILOT_BUILD, false, "default build is off");
eq(m.parseRegionCookie("a=1; av_region=IN; b=2"), "IN");
eq(m.parseRegionCookie("av_region=XX"), null);
eq(m.parseRegionCookie(""), null);
eq(m.shouldSuggestIndia({ country: "IN", choice: null, pathname: "/" }), true);
eq(m.shouldSuggestIndia({ country: "IN", choice: "US", pathname: "/" }), false, "choice remembered: never nag");
eq(m.shouldSuggestIndia({ country: "IN", choice: null, pathname: "/in/" }), false);
eq(m.shouldSuggestIndia({ country: "US", choice: null, pathname: "/" }), false);
eq(m.shouldSuggestIndia({ country: null, choice: null, pathname: "/" }), false);
eq(m.counterpartPath("/", "IN"), "/in/");
eq(m.counterpartPath("/privacy", "IN"), "/in/privacy");
eq(m.counterpartPath("/in/", "US"), "/");
eq(m.counterpartPath("/in/terms", "US"), "/terms");
eq(m.parseRupeesToPaise("150"), 15000);
eq(m.parseRupeesToPaise("abc"), null);
eq(m.monthlyEquivalentInr(150), 4560);
eq(m.HREFLANG.length, 3);
console.log(`india-check: ${n} checks ok`);
