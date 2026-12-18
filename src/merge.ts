import type { Provider, SourceName } from "./types.ts";
import { iconUrl } from "./icons.ts";
import { confirmCardRequired } from "./filters.ts";
import { windDownFor } from "./verified.ts";
import {
  baseUrlKey,
  domainKey,
  firstHttpsUrl,
  isLocalHost,
  normalizeName,
  normalizeWebUrl,
  originOf,
  uniqueStrings,
} from "./util.ts";

const KEYLESS_RE =
  /\b(?:no|without)\s+(?:an?\s+)?(?:api\s+)?key\b|\bkeyless\b|\banonymous\s+tier\b|\bno\s+(?:account|signup|registration)\b/i;

/**
 * Endpoints verified against their live API (a real chat completion sent
 * with no Authorization header, the way Magpie signs a provider added
 * without a key): they answer keyless calls, and turn a dummy bearer away,
 * so the sources' "no key" notes hold for them.
 */
const VERIFIED_KEYLESS_HOSTS = new Set([
  // The Kilo Gateway's anonymous tier answers a free model to a caller
  // with no credential (by IP) and refuses a bearer it cannot verify.
  "api.kilo.ai",
  // OVHcloud AI Endpoints' free anonymous tier, 2 RPM per IP per model.
  "oai.endpoints.kepler.ai.cloud.ovh.net",
  // GrexLabs answers its ":free" models to a caller with no credential at
  // all (checked 2026-12-18 with a real completion); its other models
  // need a key.
  "www.grexlabs.in",
]);

/**
 * Endpoints the sources still describe as keyless but whose live API turns
 * an empty or dummy key away with 401: a real key is required now.
 */
const VERIFIED_REQUIRES_KEY_HOSTS = new Set([
  // LLM7.io ended its free anonymous access; its model list prices every
  // text model, and a keyless call answers "Missing API key".
  "api.llm7.io",
]);

function endpointHost(provider: Provider): string {
  try {
    return new URL(provider.baseUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function isKeyless(provider: Provider): boolean {
  // What the live endpoints were verified to do wins over what the
  // sources' notes say: a note can lag behind the API.
  const host = endpointHost(provider);
  if (host && VERIFIED_REQUIRES_KEY_HOSTS.has(host)) return false;
  if (host && VERIFIED_KEYLESS_HOSTS.has(host)) return true;
  const text = `${provider.notes} ${provider.rateLimits} ${provider.creditCard}`.toLowerCase();
  return KEYLESS_RE.test(text);
}

const SHARED_DOMAINS = new Set([
  "github.com",
  "raw.githubusercontent.com",
  "huggingface.co",
  "google.com",
  "openai.com",
  "localhost",
]);

/**
 * Whether a base URL can be used as one.
 */
export function isUsableBaseUrl(url: string): boolean {
  if (!url) return false;
  if (url.includes("{") || url.includes("}")) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalHost(parsed.hostname))) {
      return false;
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * The base URL an agent talks to.
 *
 * A provider that lists an OpenAI-compatible endpoint besides its native
 * one gets that one: Magpie appends /chat/completions to it, which only
 * the compatible endpoint answers.
 */
export function preferredBaseUrl(provider: Provider): string {
  if (provider.openAiBaseUrl && isUsableBaseUrl(provider.openAiBaseUrl)) return provider.openAiBaseUrl;
  return provider.baseUrl;
}

export function finalizeProvider(input: Provider): Provider {
  const provider = cloneProvider(input);

  const details = new Map(provider.modelDetails.map((detail) => [detail.id, detail]));
  const models = uniqueStrings([...provider.models, ...provider.modelDetails.map((detail) => detail.id)]);
  provider.models = models;
  provider.modelDetails = models.map((id) => details.get(id) ?? { id });

  provider.requiresKey = !isKeyless(provider);
  provider.baseUrl = preferredBaseUrl(provider);
  provider.websiteUrl = provider.websiteUrl || originOf(provider.baseUrl) || originOf(provider.keysUrl);
  // A card with no dedicated key page still gets a Get Key button: the
  // provider's docs/signup page, then its website, is a working HTTPS
  // destination where the reader can find the key. Only a card with none of
  // them is left without one (and the page says so).
  provider.keysUrl = firstHttpsUrl(provider.keysUrl, provider.docsUrl, provider.websiteUrl);
  provider.docsUrl = normalizeWebUrl(provider.docsUrl);
  provider.aliases = uniqueStrings([...provider.aliases, normalizeName(provider.name), provider.id]);
  provider.iconUrl = iconUrl(provider);
  // Resolve the tristate card flag from the column and notes the sources
  // give, so the page's "Card?" badge only appears when nothing at all is
  // known.
  provider.cardRequired = confirmCardRequired(provider);

  // A free tier with an announced end date keeps its place until then. The
  // warning leads the notes (they are read from the top), and the page
  // shows it on its own line as well; once the date passes, the filters
  // retire the provider.
  const windDown = windDownFor(provider.baseUrl);
  if (windDown) {
    provider.endsOn = windDown.endsOn;
    provider.notes = withWindDownNote(provider.notes, windDown.note);
  }

  let blockedReason = "";
  if (!provider.baseUrl) {
    blockedReason = "No public API base URL listed";
  } else if (provider.baseUrl.includes("{") || provider.baseUrl.includes("}")) {
    blockedReason = "Base URL contains a placeholder that must be filled in";
  } else if (!isUsableBaseUrl(provider.baseUrl)) {
    blockedReason = "Base URL must be a plain https endpoint";
  }
  // A source that calls a provider's API "not OpenAI-compatible" does not
  // disable the button on its own: a provider with a usable https endpoint
  // is offered, and the reader decides. Only a provider with no usable
  // endpoint at all (a web-chat-only service, or an endpoint with a
  // placeholder) cannot be added.
  provider.importable = blockedReason === "";
  provider.importBlockedReason = blockedReason;
  return provider;
}

function cloneProvider(provider: Provider): Provider {
  return {
    ...provider,
    sources: [...provider.sources],    aliases: [...provider.aliases],
    models: [...provider.models],
    modelDetails: provider.modelDetails.map((detail) => ({ ...detail })),
    protocols: [...provider.protocols],
  };
}

/** Puts the wind-down sentence first, once, whatever the sources' notes say. */
function withWindDownNote(notes: string, note: string): string {
  const rest = notes.trim();
  if (rest.startsWith(note)) return rest;
  return rest ? `${note} · ${rest}` : note;
}
function keyPageScore(url: string): number {
  try {
    const parsed = new URL(url);
    let score = 0;
    if (parsed.pathname.length > 1) score += 1;
    if (/(?:api[-_]?keys?|apikey|keys|token|credential|profile|auth|settings)/i.test(parsed.pathname + parsed.hostname)) {
      score += 2;
    }
    return score;
  } catch {
    return 0;
  }
}

function mergeRateLimits(left: string, right: string): string {
  const parts = uniqueStrings([...left.split(/\s*;\s*/), ...right.split(/\s*;\s*/)]);
  return parts.join("; ");
}

function mergeNotes(left: string, right: string): string {
  const a = left.trim();
  const b = right.trim();
  if (!a) return b;
  if (!b) return a;
  const lowerA = a.toLowerCase();
  const lowerB = b.toLowerCase();
  if (lowerA.includes(lowerB)) return a;
  if (lowerB.includes(lowerA)) return b;
  // Two sources often state the same thing (a remap note, a free-tier
  // summary); keep each distinct sentence once, in order.
  const segments = a.split(/\s*·\s*/);
  for (const segment of b.split(/\s*·\s*/)) {
    if (!segments.some((existing) => existing.toLowerCase() === segment.toLowerCase())) {
      segments.push(segment);
    }
  }
  return segments.join(" · ");
}

function mergeInto(target: Provider, incoming: Provider): void {
  if (!target.baseUrl && incoming.baseUrl) target.baseUrl = incoming.baseUrl;

  // The OpenAI-compatible endpoint is the one an agent talks to; keep the
  // first one that is listed.
  if (!target.openAiBaseUrl && incoming.openAiBaseUrl) target.openAiBaseUrl = incoming.openAiBaseUrl;

  if (!target.country && incoming.country) target.country = incoming.country;

  if (!target.keysUrl && incoming.keysUrl) {
    target.keysUrl = incoming.keysUrl;
  } else if (
    incoming.keysUrl &&
    incoming.keysUrl !== target.keysUrl &&
    keyPageScore(incoming.keysUrl) > keyPageScore(target.keysUrl)
  ) {
    target.keysUrl = incoming.keysUrl;
  }

  if (!target.docsUrl && incoming.docsUrl) target.docsUrl = incoming.docsUrl;

  if (!target.websiteUrl && incoming.websiteUrl) target.websiteUrl = incoming.websiteUrl;

  for (const id of incoming.models) {
    if (!target.models.includes(id)) target.models.push(id);
  }
  const details = new Map(target.modelDetails.map((detail) => [detail.id, detail]));
  for (const incomingDetail of incoming.modelDetails) {
    const current = details.get(incomingDetail.id);
    if (!current) {
      const copy = { ...incomingDetail };
      target.modelDetails.push(copy);
      details.set(copy.id, copy);
      continue;
    }
    for (const field of ["name", "context", "maxOutput", "modality", "rateLimit"] as const) {
      if (!current[field] && incomingDetail[field]) current[field] = incomingDetail[field];
    }
  }
  for (const id of incoming.models) {
    if (!details.has(id)) {
      const detail = { id };
      target.modelDetails.push(detail);
      details.set(id, detail);
    }
  }

  target.rateLimits = mergeRateLimits(target.rateLimits, incoming.rateLimits);
  target.notes = mergeNotes(target.notes, incoming.notes);
  if (incoming.status) target.status = incoming.status;
  target.sources = uniqueStrings([...target.sources, ...incoming.sources]) as SourceName[];
  target.aliases = uniqueStrings([...target.aliases, ...incoming.aliases]);

  if (incoming.freeModelsCount != null) {
    target.freeModelsCount =
      target.freeModelsCount == null
        ? incoming.freeModelsCount
        : Math.max(target.freeModelsCount, incoming.freeModelsCount);
  }
  if (incoming.maxContext != null) {
    target.maxContext =
      target.maxContext == null ? incoming.maxContext : Math.max(target.maxContext, incoming.maxContext);
  }
  target.protocols = uniqueStrings([...target.protocols, ...incoming.protocols]);
  if (!target.creditCard && incoming.creditCard) target.creditCard = incoming.creditCard;

  // The tristate card flag: a definite yes or no from any source fills a
  // null; nothing else overrides a definite answer.
  if (target.cardRequired == null && incoming.cardRequired != null) {
    target.cardRequired = incoming.cardRequired;
  }
  if (!target.phoneRequired && incoming.phoneRequired) target.phoneRequired = incoming.phoneRequired;
  if (!target.category && incoming.category) target.category = incoming.category;
}

const GENERIC_NAME_TOKENS = new Set(["api", "ai", "cloud", "labs", "free", "the", "and", "com", "io", "app", "chat"]);

function basePath(url: string): string {
  try {
    return new URL(url).pathname.replace(/\/+$/, "") || "/";
  } catch {
    return "";
  }
}

function shareNameToken(a: string, b: string): boolean {
  const left = new Set(
    normalizeName(a)
      .split(" ")
      .filter((token) => token.length >= 3 && !GENERIC_NAME_TOKENS.has(token)),
  );
  if (!left.size) return false;
  return normalizeName(b)
    .split(" ")
    .some((token) => token.length >= 3 && !GENERIC_NAME_TOKENS.has(token) && left.has(token));
}

function canMergeByDomain(existing: Provider, incoming: Provider): boolean {
  if (basePath(existing.baseUrl) && basePath(existing.baseUrl) === basePath(incoming.baseUrl)) return true;
  return shareNameToken(existing.name, incoming.name);
}

export function mergeProviders(...groups: Provider[][]): Provider[] {
  const merged: Provider[] = [];
  const byBase = new Map<string, Provider>();
  const byName = new Map<string, Provider>();
  const byDomain = new Map<string, Provider | null>();

  const index = (provider: Provider) => {
    const base = baseUrlKey(provider.baseUrl);
    if (base && !byBase.has(base)) byBase.set(base, provider);

    for (const alias of [provider.id, provider.name, ...provider.aliases]) {
      const key = normalizeName(alias);
      if (key && !byName.has(key)) byName.set(key, provider);
    }

    const domain = domainKey(provider.baseUrl);
    if (domain && !SHARED_DOMAINS.has(domain)) {
      const previous = byDomain.get(domain);
      if (previous === undefined) byDomain.set(domain, provider);
      else if (previous !== provider) byDomain.set(domain, null);
    }
  };

  for (const group of groups) {
    for (const raw of group) {
      const provider = cloneProvider(raw);
      const base = baseUrlKey(provider.baseUrl);
      const domain = domainKey(provider.baseUrl);

      let existing: Provider | undefined;
      if (base) existing = byBase.get(base);
      if (!existing) {
        for (const alias of [provider.id, provider.name, ...provider.aliases]) {
          const hit = byName.get(normalizeName(alias));
          if (hit) {
            existing = hit;
            break;
          }
        }
      }
      if (!existing && domain && !SHARED_DOMAINS.has(domain)) {
        const hit = byDomain.get(domain);
        if (hit && canMergeByDomain(hit, provider)) existing = hit;
      }

      if (existing) {
        mergeInto(existing, provider);
        index(existing);
      } else {
        merged.push(provider);
        index(provider);
      }
    }
  }

  const usedIds = new Map<string, number>();
  const finalized = merged.map((provider) => {
    const result = finalizeProvider(provider);
    const base = result.id;
    const count = usedIds.get(base) ?? 0;
    usedIds.set(base, count + 1);
    if (count > 0) result.id = `${base}-${count + 1}`;
    return result;
  });

  finalized.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return finalized;
}
