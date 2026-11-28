// node scripts/referral-check.mjs: the referral cookie rules (web/src/lib/referral.ts):
// first click wins, 60 days, shared across *.3pandalabs.com, bad codes ignored.
import assert from "node:assert";

const { refCookieToSet, refFromCookies, normalizeRefCode, REF_COOKIE_DAYS } = await import("../src/lib/referral.ts");

let n = 0;
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  n++;
};

const host = "advault.3pandalabs.com";
const first = refCookieToSet({ search: "?ref=abcd2345", cookies: "", hostname: host });
ok(first === "3pl_ref=ABCD2345; Path=/; Max-Age=5184000; SameSite=Lax; Domain=3pandalabs.com; Secure", `first click sets the shared cookie: ${first}`);
ok(REF_COOKIE_DAYS === 60 && 5184000 === 60 * 86400, "60 days");
ok(refCookieToSet({ search: "?ref=ZZZZ9999", cookies: "a=1; 3pl_ref=ABCD2345", hostname: host }) === null, "first click wins: a second partner's link changes nothing");
ok(refCookieToSet({ search: "?ref=ABCD2345", cookies: "3pl_ref=ABCD2345", hostname: host }) === null, "same link again changes nothing");
ok(refCookieToSet({ search: "?ref=ab", cookies: "", hostname: host }) === null, "too short is ignored");
ok(refCookieToSet({ search: "?ref=<script>", cookies: "", hostname: host }) === null, "junk is ignored");
ok(refCookieToSet({ search: "", cookies: "", hostname: host }) === null, "no ref, no cookie");
ok(refCookieToSet({ search: "?ref=ABCD2345", cookies: "", hostname: "sitevault.3pandalabs.com" }).includes("Domain=3pandalabs.com"), "SiteVault host shares it");
ok(!refCookieToSet({ search: "?ref=ABCD2345", cookies: "", hostname: "localhost" }).includes("Domain="), "host-only on localhost");
ok(!refCookieToSet({ search: "?ref=ABCD2345", cookies: "", hostname: "evil3pandalabs.com" }).includes("Domain="), "look-alike host is not ours");
ok(refFromCookies("x=1; 3pl_ref=abcd2345 ; y=2") === "ABCD2345", "reads the cookie");
ok(refFromCookies("x=1") === null, "no cookie");
ok(refFromCookies("3pl_ref=bad!") === null, "bad cookie value is ignored");
ok(normalizeRefCode(" abcd2345 ") === "ABCD2345", "normalizes");

console.log(`referral-check: ${n} checks passed`);
