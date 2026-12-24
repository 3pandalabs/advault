// node scripts/ambassador-check.mjs: the ambassador code rules (web/src/lib/ambassador.ts):
// A-Z0-9 4-20, first code wins, 30 days, Secure only on the real site, Play referrer.
import assert from "node:assert";

const A = await import("../src/lib/ambassador.ts");

let n = 0;
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  n++;
};

const host = "advault.3pandalabs.com";
ok(A.cleanAmbassadorCode(" ab12cd ") === "AB12CD", "normalises");
ok(A.cleanAmbassadorCode("ABC") === null && A.cleanAmbassadorCode("A".repeat(21)) === null, "4-20 only");
ok(A.cleanAmbassadorCode("A".repeat(20)) === "A".repeat(20) && A.cleanAmbassadorCode("abcd") === "ABCD", "bounds are inclusive");
ok(A.cleanAmbassadorCode("AB-CD") === null && A.cleanAmbassadorCode("<script>") === null && A.cleanAmbassadorCode("") === null, "junk is ignored");

const first = A.ambassadorCookieToSet({ search: "?ref=abcd2345", cookies: "", hostname: host });
ok(first === "av_ref=ABCD2345; Path=/; Max-Age=2592000; SameSite=Lax; Secure", `first click sets the cookie: ${first}`);
ok(A.AMBASSADOR_DAYS === 30 && 2592000 === 30 * 86400, "30 days");
ok(!first.includes("Domain="), "host-only: the app's own domain, not shared");
ok(A.ambassadorCookieToSet({ search: "?ref=ZZZZ9999", cookies: "a=1; av_ref=ABCD2345", hostname: host }) === null, "first code wins");
ok(A.ambassadorCookieToSet({ search: "?ref=ABCD2345", cookies: "av_ref=ABCD2345", hostname: host }) === null, "same code again changes nothing");
ok(A.ambassadorCookieToSet({ search: "?ref=ab", cookies: "", hostname: host }) === null, "too short is ignored");
ok(A.ambassadorCookieToSet({ search: "", cookies: "", hostname: host }) === null, "no ref, no cookie");
ok(!A.ambassadorCookieToSet({ search: "?ref=ABCD2345", cookies: "", hostname: "localhost" }).includes("Secure"), "no Secure on localhost");
ok(!A.onRealSite("evil-advault.3pandalabs.com.example.com") && !A.onRealSite("localhost") && A.onRealSite("ADVAULT.3pandalabs.com"), "only the real host counts");
ok(A.ambassadorFromCookies("x=1; av_ref=abcd2345 ; y=2") === "ABCD2345", "reads the cookie");
ok(A.ambassadorFromCookies("av_ref=bad!") === null && A.ambassadorFromCookies("av_ref=%E0%A4%A") === null && A.ambassadorFromCookies("x=1") === null, "bad or missing cookie");
ok(A.ambassadorFromCookies("3pl_ref=ABCD2345") === null, "the partner cookie is a different program");

const play = "https://play.google.com/store/apps/details?id=com.threepandalabs.advault";
ok(A.withPlayReferrer(play, "ABCD2345") === `${play}&referrer=ref%3DABCD2345`, "Play link carries the referrer");
ok(A.withPlayReferrer(play, null) === play, "no code, no change");
const id = A.newDeviceId((k) => new Uint8Array(k).fill(171));
ok(id === "ab".repeat(16) && /^[A-Za-z0-9_-]{16,64}$/.test(id), "device id shape");

console.log(`ambassador-check: ${n} checks passed`);
