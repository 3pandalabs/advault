import { describe, expect, it } from "vitest";
import { isTestEmailDomain } from "./testEmailDomain.js";

describe("isTestEmailDomain", () => {
  it("matches example.com/.org/.net and subdomains, case-insensitively, plus .invalid", () => {
    for (const e of ["a@example.com", "B@EXAMPLE.COM", "c@sub.example.org", "d@x.y.example.net", "f@x.invalid", " a@Example.Com "]) {
      expect(isTestEmailDomain(e), e).toBe(true);
    }
  });
  it("leaves look-alikes and real domains alone", () => {
    for (const e of ["d@myexample.com", "e@example.com.au", "x@example.co", "x@notexample.org", "example.com@gmail.test", "x@example.com@real.test", "", null, undefined]) {
      expect(isTestEmailDomain(e), String(e)).toBe(false);
    }
  });
});
