import { categoryKey } from "../categories/key.js";
import { isHousingCategory } from "../audience/policy.js";

// Pure: which businesses an allowlisted CUSTOMER may not advertise on Meta in
// v1 (2026-12-19). Local, non-regulated services only. This is a deny list over
// the free-text category (plus the before/after photo flag): anything it does
// not recognise is treated as an ordinary local service, and every customer ad
// is still read by an admin before it is created. No db, no fetch.

export type RestrictedReason =
  | "real_estate"
  | "credit_financial"
  | "employment"
  | "politics_issues"
  | "health"
  | "cosmetic_weight_loss"
  | "before_after"
  | "alcohol"
  | "gambling"
  | "crypto"
  | "adult"
  | "restricted_goods"
  | "mlm";

// Order matters: the first match names the reason.
const RULES: [RestrictedReason, RegExp][] = [
  ["credit_financial", /\b(loans?|lending|lenders?|credit|payday|debt|financing|financial|insurance|invest\w*|brokerage|wealth|tax\s+(prep\w*|relief|resolution)|bail\s+bonds?)\b/i],
  ["employment", /\b(jobs?|hiring|recruit\w*|staffing|employment|careers?)\b/i],
  ["politics_issues", /\b(politic\w*|election|ballot|lobby\w*|advocacy|campaign\s+for\s+office|social\s+issues?)\b/i],
  ["cosmetic_weight_loss", /\b(cosmetic\w*|botox|fillers?|plastic\s+surgery|liposuction|weight[\s-]?loss|slimming|diet\s+(plan|program)s?|med[\s-]?spa|body\s+contouring)\b/i],
  ["health", /\b(health\w*|medical|medicine|clinic|doctors?|physicians?|chiropract\w*|therap\w*|pharmac\w*|supplements?|wellness|dermatolog\w*|optomet\w*|urgent\s+care|surgery|surgeons?|rehab\w*|hospital|nurs(e|es|ing)|counsel(l)?ing|dental|dentist\w*|orthodont\w*|vision\s+care|hearing\s+aids?)\b/i],
  ["alcohol", /\b(alcohol|liquor|spirits|wine\w*|beer|brewer(y|ies)|distiller\w*|cocktails?|taverns?|pubs?|bars?)\b/i],
  ["gambling", /\b(casinos?|gambl\w*|betting|sportsbooks?|lottery|poker|bingo)\b/i],
  ["crypto", /\b(crypto\w*|bitcoin|blockchain|nfts?|forex|day\s+trading)\b/i],
  ["adult", /\b(adult|escorts?|strip\s+clubs?|strippers?|erotic\w*|sexual\w*|sex|porn\w*|fetish)\b/i],
  ["restricted_goods", /\b(firearms?|guns?|ammo|ammunition|tobacco|vape\w*|cannabis|marijuana|dispensar(y|ies)|cbd)\b/i],
  ["mlm", /\b(mlm|multi[\s-]?level|network\s+marketing|pyramid|business\s+opportunit\w*|direct\s+sales)\b/i],
];

/** Why this business may not use Meta ads as an allowlisted customer, or null when it may. */
export function restrictedReason(
  category: string | null | undefined,
  opts: { hasBeforeAfter?: boolean } = {},
): RestrictedReason | null {
  const c = category ?? "";
  // Real estate first: housing is a Meta special ad category with its own
  // targeting limits, and stays admin/internal only in v1.
  if (isHousingCategory(c) || categoryKey(c) === "realEstate") return "real_estate";
  if (categoryKey(c) === "dentistry") return "health";
  for (const [reason, re] of RULES) if (re.test(c)) return reason;
  if (opts.hasBeforeAfter) return "before_after";
  return null;
}

export const RESTRICTED_DETAIL: Record<RestrictedReason, string> = {
  real_estate: "Facebook & Instagram ads are not available for real estate yet.",
  credit_financial: "Facebook & Instagram ads are not available for credit, loans, insurance or financial products yet.",
  employment: "Facebook & Instagram ads are not available for jobs and hiring yet.",
  politics_issues: "Facebook & Instagram ads are not available for politics or social issues yet.",
  health: "Facebook & Instagram ads are not available for health, medical or dental businesses yet.",
  cosmetic_weight_loss: "Facebook & Instagram ads are not available for cosmetic or weight-loss services yet.",
  before_after: "Facebook & Instagram ads are not available for ads that use before and after photos yet.",
  alcohol: "Facebook & Instagram ads are not available for alcohol yet.",
  gambling: "Facebook & Instagram ads are not available for gambling yet.",
  crypto: "Facebook & Instagram ads are not available for crypto or trading yet.",
  adult: "Facebook & Instagram ads are not available for adult content yet.",
  restricted_goods: "Facebook & Instagram ads are not available for firearms, tobacco, vaping or cannabis.",
  mlm: "Facebook & Instagram ads are not available for network marketing or business opportunities.",
};
