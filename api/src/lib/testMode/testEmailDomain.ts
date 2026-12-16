import { sql, type SQL } from "drizzle-orm";

// Accounts whose email domain is reserved for documentation/testing are ours,
// never real customers: example.com / .org / .net (RFC 2606) and any
// subdomain, plus the .invalid TLD (admin-made test customers, 0030).
// Decided at query time from users.email (nothing stored, no migration), so
// every real-vs-test split uses this ONE rule. It only affects the "real
// customer" side: admin / internal precedence stays with each caller.
//
// Only the domain after the LAST "@" counts, case-insensitively:
// myexample.com and example.com.au are NOT test domains.

/** Postgres regex (case-insensitive `~*`) matching a test email domain. */
export const TEST_EMAIL_DOMAIN_PATTERN = "@([^@]+\\.)?(example\\.(com|org|net)|invalid)$";

const TEST_EMAIL_DOMAIN_RE = /@(?:[^@]+\.)?(?:example\.(?:com|org|net)|invalid)$/i;

/** Pure twin of the SQL predicate, for in-memory checks. */
export function isTestEmailDomain(email: string | null | undefined): boolean {
  return !!email && TEST_EMAIL_DOMAIN_RE.test(email.trim());
}

/**
 * SQL predicate: true when `column` (a trusted identifier such as "u.email",
 * never user input) is a test-domain address.
 */
export function testEmailDomainSql(column = "email"): SQL {
  if (!/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/i.test(column)) throw new Error("bad column");
  return sql`(${sql.raw(column)} ~* ${TEST_EMAIL_DOMAIN_PATTERN})`;
}
