import type { ExclusionRule, ExcludedProvider, Provider } from "./types.ts";
import { ruleOf, verifiedExclusion } from "./verified.ts";

/**
 * The rules that decide which providers this page shows.
 *
 * Everything here is a filter on the merged provider list, kept in one place
 * so it is easy to see what is dropped and why.
 */

// ---------------------------------------------------------------------------
// Mainland-China-only providers
// ---------------------------------------------------------------------------

/** Hosts under these suffixes serve mainland China only. */
const CN_DOMAIN_SUFFIXES = [".cn", ".com.cn", ".net.cn", ".org.cn", ".gov.cn"];

/**
 * What a vendor is called is not what it serves: Z.ai (Zhipu), SiliconFlow
 * and the rest of the China-founded vendors all run international platforms
 * that work with a global login, so nothing is excluded by name. Whether an
 * entry is the mainland tier is decided by its endpoints and its notes.
 */
const CN_ONLY_NOTE_PATTERNS: RegExp[] = [
  /china[-\s]only/i,
  /only\s+(?:available|accessible|usable)\s+in\s+china/i,
  /mainland\s+china/i,
  /chinese\s+phone(?:\s+number)?/i,
  /real[-\s]name\s+(?:\(ID\)\s+)?verification/i,
  /real[-\s]name[-\s]verified/i,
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

/**
 * Whether a provider is a mainland-China-only entry.
 *
 * An entry is the mainland tier when every endpoint it lists sits on a
 * `.cn` domain (no usable international equivalent), or when its notes say
 * the access is China-only, needs a Chinese phone number, or a China
 * real-name/ID verification. A provider that also names an international,
 * non-CN endpoint stays visible, whatever its country code or vendor name.
 */
export function isChinaOnly(provider: Provider): boolean {
  const notes = `${provider.notes} ${provider.rateLimits}`;
  if (CN_ONLY_NOTE_PATTERNS.some((pattern) => pattern.test(notes))) return true;

  const urls = [provider.baseUrl, provider.keysUrl, provider.websiteUrl].filter(Boolean);
  if (!urls.length) return false;
  // Every endpoint on the card sits on a .cn domain: no usable
  // international equivalent is listed, so the entry is the mainland tier.
  return !urls.some((url) => Boolean(hostOf(url)) && !isChinaDomain(url));
}

// ---------------------------------------------------------------------------
// Providers that need a payment card
// ---------------------------------------------------------------------------

/** Values of the sources' "Credit Card?" column that mean a card is needed. */
const CARD_REQUIRED_VALUES = /^(?:yes|required|card required|payment required|💳|y)$/i;

/** Values of the column that say no card is needed, cleanly. */
const CARD_NOT_REQUIRED_VALUES = /^(?:no|registration|email|phone(?:\s+verification)?|github|google)$/i;

/**
 * Whether a provider's tristate "Credit Card?" column says a card is
 * needed. Yes-like values answer true, No-like ones false, anything else
 * (empty, "-", "Unconfirmed") null: the sources do not say.
 */
export function creditCardColumnValue(raw: string | undefined | null): boolean | null {
  const column = String(raw ?? "").trim();
  if (!column || column === "-" || /^n\/a$/i.test(column)) return null;
  if (CARD_REQUIRED_VALUES.test(column)) return true;
  if (CARD_NOT_REQUIRED_VALUES.test(column)) return false;
  return null;
}

/** Notes that say no card is needed; they win over the phrases above. */
const NO_CARD_PATTERNS: RegExp[] = [
  /\bno\s+(?:\w+\s+or\s+)?credit\s+card\b/i,
  /\bno\s+card\b/i,
  /\bno\s+card\s+required\b/i,
  /\bwithout\s+(?:a\s+)?credit\s+card\b/i,
  /\bwithout\s+(?:a\s+)?payment\s+card\b/i,
  /\bno\s+payment\s+card\b/i,
  /\bcard\s+is\s+never\s+charged\b/i,
  /\bnever\s+charged\b/i,
  /\bno[-\s]card\s+free\s+usage\b/i,
];

/**
 * Notes that name a card requirement outright. Used on their own when a
 * source already said no card is needed, so an ambiguous mention ("the
 * summary mentions adding a card, which applies to top-ups") cannot
 * override the source's verified no-card statement.
 */
const STRONG_CARD_NOTE_PATTERNS: RegExp[] = [
  /requires?\s+(?:verifying|adding)\s+a\s+(?:payment|credit|debit)\s+card/i,
  /verifying\s+a\s+(?:payment|credit|debit)\s+card/i,
  /(?:payment|credit|debit)\s+card(?:\s+is)?\s+required/i,
  /requires?\s+a\s+(?:payment|credit|debit)\s+card/i,
  /requires?\s+an?\s+credit\s+card/i,
  /card\s+check/i,
  /card\s+on\s+file/i,
  /need(?:s)?\s+to\s+add\s+a\s+card/i,
  /billing\s+(?:is\s+)?required/i,
  /debit\s+card/i,
  /payment\s+method\s+required/i,
];

/** Weaker mentions that only count when no source said "no card". */
const WEAK_CARD_NOTE_PATTERNS: RegExp[] = [/add\s+a\s+card/i, /adding\s+a\s+card/i];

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

/**
 * Whether the notes name a card requirement. The no-card phrases are
 * stripped first, so "no credit card: ... a Google sign-up needs a card on
 * file" still reads as a requirement. When a source already said no card
 * is needed (the tristate or the column), only the outright requirement
 * phrases count — an ambiguous mention cannot override the source.
 */
function notesSayCard(provider: Provider): boolean {
  const text = `${provider.notes} ${provider.rateLimits}`;
  const column = String(provider.creditCard || "").trim();
  const explicitNoCard =
    provider.cardRequired === false || (Boolean(column) && CARD_NOT_REQUIRED_VALUES.test(column));
  const patterns = explicitNoCard ? STRONG_CARD_NOTE_PATTERNS : [...STRONG_CARD_NOTE_PATTERNS, ...WEAK_CARD_NOTE_PATTERNS];
  const stripped = withoutNegations(text);
  return patterns.some((pattern) => pattern.test(stripped));
}

export function requiresCreditCard(provider: Provider): boolean {
  if (provider.cardRequired === true) return true;

  const column = String(provider.creditCard || "").trim();
  if (column && CARD_REQUIRED_VALUES.test(column)) return true;

  // The notes are checked whatever the column or the tristate says: the
  // sources disagree sometimes (a "No" column beside a "card check" note),
  // and a card check always excludes.
  return notesSayCard(provider);
}

/**
 * Resolves a provider's card requirement to true, false or null from every
 * signal the sources give: the tristate flag, the "Credit Card?" column,
 * and the notes (where the no-card phrases win first). Null means the
 * sources genuinely do not say — the page then shows a "Card?" badge
 * instead of guessing.
 */
export function confirmCardRequired(provider: Provider): boolean | null {
  if (provider.cardRequired === true) return true;

  const column = String(provider.creditCard || "").trim();
  if (column && CARD_REQUIRED_VALUES.test(column)) return true;
  if (notesSayCard(provider)) return true;

  // A definite "No" anywhere is a clean no.
  if (provider.cardRequired === false) return false;
  if (column && CARD_NOT_REQUIRED_VALUES.test(column)) return false;
  if (NO_CARD_PATTERNS.some((pattern) => pattern.test(`${provider.notes} ${provider.rateLimits}`))) return false;
  return null;
}

/**
 * Whether the card requirement is merely unconfirmed: the sources do not
 * say either way, and their notes do not mention a card. Such a provider
 * stays visible with a subtle "Card?" badge instead of being hidden.
 */
export function cardUnconfirmed(provider: Provider): boolean {
  return confirmCardRequired(provider) === null;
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
  /** Free tiers that no longer exist, and ones whose announced end date has passed. */
  retired: Provider[];
  /** Every provider left out, with the exact reason. */
  excluded: ExcludedProvider[];
}

function exclusion(
  provider: Provider,
  rule: ExclusionRule,
  reason: string,
  evidence = "",
  checked = "",
): ExcludedProvider {
  return { id: provider.id, name: provider.name, rule, reason, evidence, checked };
}

/** Why a provider counts as mainland-China-only, in a sentence. */
function chinaReason(provider: Provider): string {
  const urls = [provider.baseUrl, provider.keysUrl, provider.websiteUrl].filter(Boolean);
  if (urls.length && !urls.some((url) => Boolean(hostOf(url)) && !isChinaDomain(url))) {
    return "Every listed endpoint is on a mainland-China domain, with no international one.";
  }
  return "Its notes say the access needs a Chinese phone number or real-name verification, or is mainland-China-only.";
}

/** Why a provider counts as needing a payment card, in a sentence. */
function cardReason(provider: Provider): string {
  if (provider.cardRequired === true) return "Its source flags the free tier as needing a payment card.";
  const column = String(provider.creditCard || "").trim();
  if (column && CARD_REQUIRED_VALUES.test(column)) return `Its "Credit Card?" column says "${column}".`;
  return "Its notes say a payment card is needed for the free tier.";
}

/**
 * Applies every rule to the merged provider list and reports what was
 * dropped and why, so the page can say so.
 *
 * What a live check found (src/verified.ts) is decided first, so a dead
 * free tier is reported with its own reason instead of a generic one.
 * `now` is the time the list is read at: a free tier that announced an end
 * date stays listed, with a warning, until that date has passed.
 */
export function applyFilters(providers: Provider[], now: number = Date.now()): FilterOutcome {
  const kept: Provider[] = [];
  const chinaOnly: Provider[] = [];
  const cardRequired: Provider[] = [];
  const unusable: Provider[] = [];
  const retired: Provider[] = [];
  const excluded: ExcludedProvider[] = [];
  const buckets = { chinaOnly, cardRequired, unusable, retired };

  for (const provider of providers) {
    const fact = verifiedExclusion(provider, now);
    if (fact) {
      buckets[ruleOf(fact.kind)].push(provider);
      excluded.push(exclusion(provider, ruleOf(fact.kind), fact.reason, fact.evidence, fact.checked));
      continue;
    }
    if (isChinaOnly(provider)) {
      chinaOnly.push(provider);
      excluded.push(exclusion(provider, "chinaOnly", chinaReason(provider)));
      continue;
    }
    if (requiresCreditCard(provider)) {
      cardRequired.push(provider);
      excluded.push(exclusion(provider, "cardRequired", cardReason(provider)));
      continue;
    }
    if (isUnusable(provider)) {
      unusable.push(provider);
      excluded.push(
        exclusion(provider, "unusable", "Nothing to act on: no public API endpoint to add and no website or key page to open."),
      );
      continue;
    }
    kept.push(provider);
  }

  return { kept, chinaOnly, cardRequired, unusable, retired, excluded };
}
