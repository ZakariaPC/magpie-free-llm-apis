import type { Provider } from "./types.ts";

/**
 * The rules that decide which providers this page shows.
 *
 * Everything here is a filter on the merged provider list, kept in one place
 * so it is easy to see what is dropped and why.
 */

// ---------------------------------------------------------------------------
// China-only providers
// ---------------------------------------------------------------------------

/** Hosts under these suffixes serve mainland China only. */
const CN_DOMAIN_SUFFIXES = [".cn", ".com.cn", ".net.cn", ".org.cn", ".gov.cn"];

/**
 * Provider names whose free tier is a mainland-China tier.
 *
 * These are excluded whatever their endpoints are: the free GLM API and
 * the CN platforms behind them are the mainland tier, and a listing that
 * also names an international endpoint is a different provider.
 */
const CN_ALWAYS_NAME_PATTERNS: RegExp[] = [
  /^z ?ai\b/i,
  /^zhipu\b/i,
  /^bigmodel\b/i,
];

/**
 * The same for the CN platforms that also have an international tier
 * (ModelScope, SiliconFlow and the rest): these are excluded unless the
 * listing names an international, non-CN endpoint.
 */
const CN_CONDITIONAL_NAME_PATTERNS: RegExp[] = [
  /^modelscope\b/i,
  /^siliconflow\b/i,
  /^silicon ?cloud\b/i,
  /^volc?engine\b/i,
  /^volces\b/i,
  /^dashscope\b/i,
  /^bailian\b/i,
  /^hunyuan\b/i,
  /^qwen\b/i,
  /^ernie\b/i,
  /^baichuan\b/i,
  /^qianfan\b/i,
  /^wenxin\b/i,
  /^tongyi\b/i,
  /^minimax\b/i,
  /^stepfun\b/i,
  /^kimi\b/i,
  /^moonshot\b/i,
];

/** Notes that say the provider cannot be used from outside mainland China. */
const CN_ONLY_NOTE_PATTERNS: RegExp[] = [
  /china[-\s]only/i,
  /only\s+(?:available|accessible|usable)\s+in\s+china/i,
  /mainland\s+china/i,
  /chinese\s+phone(?:\s+number)?/i,
  /real[-\s]name\s+verification/i,
  /实名认证/,
  /中文实名/,
];

function hostOf(url: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function isChinaDomain(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  return CN_DOMAIN_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix));
}

function matchesAny(names: string[], patterns: RegExp[]): boolean {
  for (const name of names) {
    const value = String(name || "").trim();
    if (!value) continue;
    for (const pattern of patterns) {
      if (pattern.test(value)) return true;
    }
  }
  return false;
}

/**
 * Whether a provider is a mainland-China-only entry.
 *
 * A provider named like a China-only vendor but serving an international
 * endpoint (a non-CN host) is kept for the conditional list: the name is
 * not the point, the endpoint is. Z AI and Zhipu are excluded either way,
 * since their free GLM API is the mainland tier.
 */
export function isChinaOnly(provider: Provider): boolean {
  if (provider.country && provider.country.trim().toUpperCase() === "CN") return true;

  const urls = [provider.baseUrl, provider.keysUrl, provider.websiteUrl];
  if (urls.some((url) => isChinaDomain(url))) return true;

  const names = [provider.name, provider.id, ...(provider.aliases || [])];
  if (matchesAny(names, CN_ALWAYS_NAME_PATTERNS)) return true;

  if (matchesAny(names, CN_CONDITIONAL_NAME_PATTERNS)) {
    const international = urls.some((url) => {
      const host = hostOf(url);
      return Boolean(host) && !isChinaDomain(url);
    });
    // No endpoint at all is not an international one: the vendor is CN-only.
    if (!international) return true;
  }

  const notes = `${provider.notes} ${provider.rateLimits}`;
  return CN_ONLY_NOTE_PATTERNS.some((pattern) => pattern.test(notes));
}

// ---------------------------------------------------------------------------
// Providers that need a payment card
// ---------------------------------------------------------------------------

/** Values of the sources' "Credit Card?" column that mean a card is needed. */
const CARD_REQUIRED_VALUES = /^(?:yes|required|card required|payment required|💳|y)$/i;

/** Notes that say a card has to be added or verified. */
const CARD_REQUIRED_NOTE_PATTERNS: RegExp[] = [
  /requires?\s+(?:verifying|adding)\s+a\s+(?:payment|credit|debit)\s+card/i,
  /verifying\s+a\s+(?:payment|credit|debit)\s+card/i,
  /(?:payment|credit|debit)\s+card(?:\s+is)?\s+required/i,
  /requires?\s+a\s+(?:payment|credit|debit)\s+card/i,
  /requires?\s+an?\s+credit\s+card/i,
  /card\s+check/i,
  /card\s+on\s+file/i,
  /add\s+a\s+card/i,
  /adding\s+a\s+card/i,
  /billing\s+(?:is\s+)?required/i,
  /debit\s+card/i,
  /payment\s+method\s+required/i,
];

/** Notes that say no card is needed; they win over the phrases above. */
const NO_CARD_PATTERNS: RegExp[] = [
  /\bno\s+credit\s+card\b/i,
  /\bno\s+card\s+required\b/i,
  /\bwithout\s+(?:a\s+)?credit\s+card\b/i,
  /\bwithout\s+(?:a\s+)?payment\s+card\b/i,
  /\bno\s+payment\s+card\b/i,
  /\bcard\s+is\s+never\s+charged\b/i,
  /\bnever\s+charged\b/i,
  /\bno[-\s]card\s+free\s+usage\b/i,
];

/**
 * Strips the phrases that say no card is needed, so a note such as
 * "no credit card: ... a Google sign-up needs a card on file" still reads
 * as a card requirement.
 */
function withoutNegations(text: string): string {
  let out = text;
  for (const pattern of NO_CARD_PATTERNS) {
    out = out.replace(new RegExp(pattern.source, "gi"), " ");
  }
  return out;
}

export function requiresCreditCard(provider: Provider): boolean {
  const column = String(provider.creditCard || "").trim();
  if (column && CARD_REQUIRED_VALUES.test(column)) return true;

  const notes = withoutNegations(`${provider.notes} ${provider.rateLimits}`);
  return CARD_REQUIRED_NOTE_PATTERNS.some((pattern) => pattern.test(notes));
}

// ---------------------------------------------------------------------------
// Providers with nothing actionable
// ---------------------------------------------------------------------------

/**
 * Whether a provider has nothing a reader can act on: no endpoint Magpie
 * could add and no website or key page to open either (Cline and Perch AI
 * in the sources' lists). A card like that only takes space, so it is left
 * out entirely. A provider with a real site but no usable endpoint stays:
 * its key page is still worth a visit.
 */
export function isUnusable(provider: Provider): boolean {
  return !provider.importable && !provider.keysUrl && !provider.websiteUrl;
}

// ---------------------------------------------------------------------------
// Applying the filters
// ---------------------------------------------------------------------------

export interface FilterOutcome {
  kept: Provider[];
  chinaOnly: Provider[];
  cardRequired: Provider[];
  unusable: Provider[];
}

/**
 * Applies every rule to the merged provider list and reports what was
 * dropped and why, so the page can say so.
 */
export function applyFilters(providers: Provider[]): FilterOutcome {
  const kept: Provider[] = [];
  const chinaOnly: Provider[] = [];
  const cardRequired: Provider[] = [];
  const unusable: Provider[] = [];

  for (const provider of providers) {
    if (isChinaOnly(provider)) {
      chinaOnly.push(provider);
      continue;
    }
    if (requiresCreditCard(provider)) {
      cardRequired.push(provider);
      continue;
    }
    if (isUnusable(provider)) {
      unusable.push(provider);
      continue;
    }
    kept.push(provider);
  }

  return { kept, chinaOnly, cardRequired, unusable };
}
