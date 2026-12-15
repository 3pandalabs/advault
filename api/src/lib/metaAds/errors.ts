import { MetaAdsApiError } from "./client.js";

// The error type every Meta launch path throws, and the plain-language
// mapping for Meta's own failures. The UI must never show raw Meta JSON.

export class MetaLaunchError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string,
    readonly status = 409,
    readonly extra?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export type MetaFailureKind = "policy" | "payment" | "account_restricted" | "token" | "rate_limit" | "other";

export type FriendlyMetaError = { kind: MetaFailureKind; message: string };

const MESSAGES: Record<MetaFailureKind, string> = {
  policy:
    "Meta's ad policies don't allow something in this ad. Check the wording, the website and the category, change it and try again.",
  payment:
    "There is a problem with the payment method on the ad account. An AdVault admin needs to fix billing before this ad can run.",
  account_restricted:
    "The ad account is restricted or disabled by Meta. An AdVault admin needs to sort it out before this ad can run.",
  token: "AdVault's connection to Meta needs to be renewed. An AdVault admin has been asked to fix it; try again later.",
  rate_limit: "Meta is busy right now. Wait a few minutes and try again.",
  other: "Meta could not complete this. Try again in a few minutes, or ask an AdVault admin.",
};

/**
 * Meta error -> one of a few plain sentences. Only the numeric code, subcode
 * and (lowercased) text are read; nothing from Meta is passed through.
 */
export function friendlyMetaError(e: Pick<MetaAdsApiError, "message" | "code" | "subcode" | "userMessage" | "status">): FriendlyMetaError {
  const text = `${e.userMessage ?? ""} ${e.message ?? ""}`.toLowerCase();
  const code = e.code;
  let kind: MetaFailureKind = "other";
  if (code === 190 || code === 102 || code === 463 || code === 467 || /access token|session has expired|oauth/.test(text)) {
    kind = "token";
  } else if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80004 || /too many calls|rate limit|request limit/.test(text)) {
    kind = "rate_limit";
  } else if (/payment|billing|funding source|credit card|card was declined|spend limit/.test(text)) {
    kind = "payment";
  } else if (/account.{0,30}(disabled|restricted|suspended|closed|unsettled)|disabled.{0,20}account|restricted from/.test(text)) {
    kind = "account_restricted";
  } else if (/polic|disapprov|violat|special ad categor|not allowed to (advertise|run)|prohibited|ads rejected|discriminat/.test(text)) {
    kind = "policy";
  } else if (code === 200 || code === 10 || code === 299) {
    kind = "token";
  }
  return { kind, message: MESSAGES[kind] };
}
