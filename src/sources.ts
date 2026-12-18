import type {
  FreeLlmData,
  FreeLlmModelRaw,
  FreeLlmProviderRaw,
  HubData,
  HubProviderRaw,
  MnfstData,
  MnfstProviderRaw,
  MnfstReadme,
  ModelDetail,
  OpenFreellmBestModelsEntry,
  OpenFreellmDirectoryEntry,
  OpenFreellmQuickRefEntry,
  OpenFreellmReadme,
  OpenFreellmStatus,
  Provider,
  SourceName,
} from "./types.ts";
import { creditCardColumnValue } from "./filters.ts";
import { isUsableBaseUrl } from "./merge.ts";
import {
  cleanText,
  errorMessage,
  nameKeys,
  normalizeBaseUrl,
  normalizeName,
  normalizeWebUrl,
  originOf,
  slugify,
  uniqueStrings,
} from "./util.ts";

export const SOURCE_URLS = {
  mnfst: "https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/data.json",
  mnfstReadme: "https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/README.md",
  openStatus: "https://raw.githubusercontent.com/open-free-llm-api/awesome-freellm-apis/main/status.json",
  openReadme: "https://raw.githubusercontent.com/open-free-llm-api/awesome-freellm-apis/main/README.md",
  hub: "https://freellmapihub.com/api/v1/providers.json",
  hubFallback: "https://raw.githubusercontent.com/pacocartones/free-llm-api-hub/main/data/providers.json",
  freellm: "https://free-llm.com/catalog.json",
  freellmFallback: "https://cdn.jsdelivr.net/gh/nejib1/Free-LLM@main/data/providers.json",
} as const;

export const DEFAULT_TIMEOUT_MS = 15_000;

export async function fetchText(
  url: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json, text/markdown, text/plain, */*",
        "User-Agent": "magpie-free-llm-apis",
      },
    });
    if (!res.ok) {
      try {
        await res.body?.cancel?.();
      } catch {
        // ignore
      }
      const status = `${res.status}${res.statusText ? ` ${res.statusText}` : ""}`;
      throw new Error(`HTTP ${status}`);
    }
    return await res.text();
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    if (name === "AbortError" || name === "TimeoutError") {
      throw new Error(`timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function cleanRateLimit(value: unknown): string {
  const text = cleanText(value);
  if (!text || /^[-—–]+$/.test(text) || /^n\/a$/i.test(text)) return "";
  return text;
}

export function parseMnfstData(raw: string | unknown): MnfstData {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch (error) {
      throw new Error(`mnfst data.json is not valid JSON: ${errorMessage(error)}`);
    }
  }
  if (!data || typeof data !== "object" || !Array.isArray((data as { providers?: unknown }).providers)) {
    throw new Error("mnfst data.json has no providers array");
  }
  const obj = data as { lastUpdated?: unknown; providers: unknown[] };
  return {
    lastUpdated: cleanText(obj.lastUpdated),
    providers: obj.providers.filter((item): item is MnfstProviderRaw => Boolean(item) && typeof item === "object"),
  };
}

export function normalizeMnfst(data: MnfstData, readme?: MnfstReadme | null): Provider[] {
  const out: Provider[] = [];
  for (const raw of data.providers) {
    const name = cleanText(raw.name);
    if (!name) continue;
    const modelsRaw = Array.isArray(raw.models) ? raw.models : [];
    const models: string[] = [];
    const modelDetails: ModelDetail[] = [];
    for (const item of modelsRaw) {
      if (!item || typeof item !== "object") continue;
      const model = item as Record<string, unknown>;
      const rawId = cleanText(model.id);
      const rawName = cleanText(model.name);
      // mnfst adds a "+ N more models" placeholder row when it truncates a
      // long model list; it is not a model id.
      if (!rawId && /^\+\s*\d+\s+more\b/i.test(rawName)) continue;
      const id = rawId || rawName;
      if (!id || models.includes(id)) continue;
      models.push(id);
      const detail: ModelDetail = { id };
      const modelName = rawName;
      const context = cleanText(model.context);
      const maxOutput = cleanText(model.maxOutput);
      const modality = cleanText(model.modality);
      const rateLimit = cleanRateLimit(model.rateLimit);
      if (modelName && modelName !== id) detail.name = modelName;
      if (context) detail.context = context;
      if (maxOutput) detail.maxOutput = maxOutput;
      if (modality) detail.modality = modality;
      if (rateLimit) detail.rateLimit = rateLimit;
      modelDetails.push(detail);
    }
    const baseUrl = normalizeBaseUrl(raw.baseUrl);
    const keysUrl = normalizeWebUrl(raw.url);
    const rateLimits = uniqueStrings(modelDetails.map((detail) => detail.rateLimit || "")).join("; ");
    out.push(
      makeProvider({
        name,
        baseUrl,
        keysUrl,
        models,
        modelDetails,
        rateLimits,
        notes: cleanText(raw.description),
        sources: ["mnfst"],
        aliases: nameKeys(name),
        country: cleanText(raw.country),
        openAiBaseUrl: readme?.openAiBaseUrls?.[normalizeName(name)] || "",
      }),
    );
  }
  return out;
}

/**
 * Reads the OpenAI-compatible base URLs out of mnfst's README.
 *
 * The README lists a provider's native endpoint and, for the vendors that
 * have one, its OpenAI-compatible endpoint under its own heading. The
 * compatible one is the one an agent should talk to.
 */
export function parseMnfstReadme(markdown: string): MnfstReadme {
  const openAiBaseUrls: Record<string, string> = {};
  const lines = markdown.split(/\r?\n/);
  let current = "";

  for (const line of lines) {
    const heading = /^###\s+\[([^\]]+)\]/.exec(line);
    if (heading) {
      current = normalizeName(heading[1]);
      continue;
    }
    const compatible = /^OpenAI-compatible base URL:\s*`([^`]+)`/i.exec(line);
    if (compatible && current) {
      const url = normalizeBaseUrl(compatible[1]);
      if (url && !openAiBaseUrls[current]) openAiBaseUrls[current] = url;
    }
  }

  return { openAiBaseUrls };
}

export function parseOpenFreellmStatus(raw: string | unknown): OpenFreellmStatus {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch (error) {
      throw new Error(`open-free-llm-api status.json is not valid JSON: ${errorMessage(error)}`);
    }
  }
  if (!data || typeof data !== "object" || !Array.isArray((data as { providers?: unknown }).providers)) {
    throw new Error("open-free-llm-api status.json has no providers array");
  }
  const obj = data as { catalog_updated_at?: unknown; generated_at?: unknown; providers: unknown[] };
  return {
    catalog_updated_at: cleanText(obj.catalog_updated_at),
    generated_at: cleanText(obj.generated_at),
    providers: obj.providers.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object"),
  };
}

function splitTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return null;
  return trimmed
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, "")));
}

function extractSection(markdown: string, begin: string, end: string, fallbackHeading: string): string {
  const start = markdown.indexOf(begin);
  if (start >= 0) {
    const stop = markdown.indexOf(end, start + begin.length);
    if (stop > start) return markdown.slice(start + begin.length, stop);
  }
  const heading = markdown.indexOf(fallbackHeading);
  if (heading < 0) return "";
  const rest = markdown.slice(heading + fallbackHeading.length);
  const next = rest.search(/\n##\s/);
  return next >= 0 ? rest.slice(0, next) : rest;
}

function extractHref(cell: string): string {
  const href = /href="([^"]+)"/i.exec(cell) || /href='([^']+)'/i.exec(cell);
  if (href) return href[1];
  const bare = /\((https?:\/\/[^)\s]+)\)/i.exec(cell);
  if (bare) return bare[1];
  return cell;
}

export function parseOpenFreellmReadme(markdown: string): OpenFreellmReadme {
  const quickRef: Record<string, OpenFreellmQuickRefEntry> = {};
  const bestModels: Record<string, OpenFreellmBestModelsEntry> = {};
  const directory: Record<string, OpenFreellmDirectoryEntry> = {};

  const quickSection = extractSection(
    markdown,
    "<!-- BEGIN_QUICK_REF -->",
    "<!-- END_QUICK_REF -->",
    "## Quick Reference",
  );
  for (const line of quickSection.split(/\r?\n/)) {
    const cells = splitTableRow(line);
    if (!cells || cells.length < 4 || isSeparatorRow(cells)) continue;
    if (/^provider$/i.test(cells[0])) continue;
    const name = cells[0].trim();
    if (!name) continue;
    const baseUrl = normalizeBaseUrl(cells[1].replace(/`/g, ""));
    const keysUrl = normalizeWebUrl(extractHref(cells[2]).replace(/`/g, ""));
    const creditCard = cells[3].trim() === "-" ? "" : cells[3].trim();
    quickRef[normalizeName(name)] = { name, baseUrl, keysUrl, creditCard };
  }

  const bestSection = extractSection(
    markdown,
    "<!-- BEGIN_BEST_MODELS -->",
    "<!-- END_BEST_MODELS -->",
    "## Best Free Models by Provider",
  );
  let lastProvider = "";
  for (const line of bestSection.split(/\r?\n/)) {
    const cells = splitTableRow(line);
    if (!cells || cells.length < 5 || isSeparatorRow(cells)) continue;
    if (/^provider$/i.test(cells[0])) continue;
    const providerCell = cells[0].trim();
    if (providerCell) lastProvider = providerCell;
    const providerName = providerCell || lastProvider;
    if (!providerName) continue;
    const key = normalizeName(providerName);
    const entry =
      bestModels[key] ??
      (bestModels[key] = { name: providerName, models: [], rateLimits: [], maxContext: "" });
    const modelId = cells[2].replace(/`/g, "").trim();
    if (modelId && modelId !== "-" && !entry.models.includes(modelId)) entry.models.push(modelId);
    const rateLimit = cleanRateLimit(cells[4]);
    if (rateLimit && !entry.rateLimits.includes(rateLimit)) {
      entry.rateLimits.push(rateLimit);
    }
    const maxContext = cells[3].trim();
    if (maxContext && maxContext !== "-" && !entry.maxContext) entry.maxContext = maxContext;
  }

  const directorySections = [
    ["<!-- BEGIN_PERMANENT_FREE -->", "<!-- END_PERMANENT_FREE -->"],
    ["<!-- BEGIN_RENEWABLE -->", "<!-- END_RENEWABLE -->"],
  ];
  for (const [begin, end] of directorySections) {
    const section = extractSection(markdown, begin, end, "");
    for (const line of section.split(/\r?\n/)) {
      const cells = splitTableRow(line);
      if (!cells || cells.length < 5 || isSeparatorRow(cells)) continue;
      if (/^provider$/i.test(cells[0])) continue;
      const name = cells[0].trim();
      if (!name) continue;
      directory[normalizeName(name)] = {
        name,
        freeModels: cells[1].trim(),
        creditCard: cells[2].trim(),
        maxContext: cells[3].trim(),
        modalities: cells[4].trim(),
      };
    }
  }

  return { quickRef, bestModels, directory };
}

function pickCreditCard(quickCard: string | undefined, directoryCard: string | undefined): string {
  if (quickCard && quickCard !== "-") return quickCard;
  if (directoryCard && directoryCard !== "-" && !/credit model/i.test(directoryCard)) {
    // Keep only card/registration style values, not credit promotions.
    if (/^(no|yes|registration|phone|email|card|required)/i.test(directoryCard)) return directoryCard;
  }
  return "";
}

function parseCount(raw: string | undefined): number | null {
  const value = Number(String(raw ?? "").replace(/[^0-9]/g, ""));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function normalizeOpenFreellm(status: OpenFreellmStatus | null, readme: OpenFreellmReadme | null): Provider[] {
  const out: Provider[] = [];
  const seen = new Set<string>();
  const push = (provider: Provider) => {
    out.push(provider);
    seen.add(normalizeName(provider.name));
  };

  if (status) {
    for (const raw of status.providers) {
      const name = cleanText(raw.provider);
      if (!name) continue;
      const key = normalizeName(name);
      if (seen.has(key)) continue;
      const qr = readme?.quickRef[key];
      const bm = readme?.bestModels[key];
      const dir = readme?.directory[key];
      const baseUrl = normalizeBaseUrl(raw.base_url) || qr?.baseUrl || "";
      const keysUrl = normalizeWebUrl(raw.api_key_url) || qr?.keysUrl || "";
      const models = uniqueStrings(bm?.models || []);
      const rateLimits = uniqueStrings(bm?.rateLimits || []).join("; ");
      const protocols = Array.isArray(raw.verified_protocols)
        ? uniqueStrings(raw.verified_protocols.map((item) => cleanText(item)))
        : [];
      const maxContextRaw = Number(raw.max_context);
      const freeCountRaw = Number(raw.free_models_count);
      const creditCard = pickCreditCard(qr?.creditCard, dir?.creditCard);
      push(
        makeProvider({
          name,
          baseUrl,
          keysUrl,
          models,
          rateLimits,
          notes: cleanText(raw.tagline),
          status: cleanText(raw.status),
          sources: ["open-free-llm-api"],
          aliases: [...nameKeys(name), normalizeName(cleanText(raw.slug))],
          freeModelsCount: Number.isFinite(freeCountRaw) && freeCountRaw >= 0 ? freeCountRaw : null,
          maxContext: Number.isFinite(maxContextRaw) && maxContextRaw > 0 ? maxContextRaw : null,
          protocols,
          creditCard,
          cardRequired: creditCardColumnValue(creditCard),
        }),
      );
    }
  }

  if (readme) {
    const keys = new Set<string>([
      ...Object.keys(readme.quickRef),
      ...Object.keys(readme.bestModels),
      ...Object.keys(readme.directory),
    ]);
    for (const key of keys) {
      if (seen.has(key)) continue;
      const qr = readme.quickRef[key];
      const bm = readme.bestModels[key];
      const dir = readme.directory[key];
      const name = qr?.name || bm?.name || dir?.name;
      if (!name) continue;
      const baseUrl = qr?.baseUrl || "";
      const keysUrl = qr?.keysUrl || "";
      const models = uniqueStrings(bm?.models || []);
      const rateLimits = uniqueStrings(bm?.rateLimits || []).join("; ");
      const creditCard = pickCreditCard(qr?.creditCard, dir?.creditCard);
      push(
        makeProvider({
          name,
          baseUrl,
          keysUrl,
          models,
          rateLimits,
          notes: "",
          status: "",
          sources: ["open-free-llm-api"],
          aliases: nameKeys(name),
          freeModelsCount: parseCount(dir?.freeModels),
          maxContext: null,
          protocols: [],
          creditCard,
          cardRequired: creditCardColumnValue(creditCard),
        }),
      );
    }
  }

  return out;
}

export function parseHubData(raw: string | unknown): HubData {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch (error) {
      throw new Error(`free-llm-api-hub providers.json is not valid JSON: ${errorMessage(error)}`);
    }
  }
  if (!data || typeof data !== "object" || !Array.isArray((data as { providers?: unknown }).providers)) {
    throw new Error("free-llm-api-hub providers.json has no providers array");
  }
  const obj = data as { generated?: unknown; providers: unknown[] };
  return {
    generated: cleanText(obj.generated),
    providers: obj.providers.filter((item): item is HubProviderRaw => Boolean(item) && typeof item === "object"),
  };
}

function hubExpiresNote(expires: unknown): string {
  const text = cleanText(expires);
  return text ? `Free offer expires: ${text}` : "";
}

/**
 * Normalizes the free-llm-api-hub dataset.
 *
 * Only text/chat LLM entries with a confirmed OpenAI-compatible endpoint
 * are kept (skip image-only, STT/TTS-only, embedding-only, rerank-only or
 * OCR-only rows). The dataset's tristate `card_required` maps straight to
 * the provider's tristate, so an unconfirmed card requirement stays
 * visible with a "Card?" badge instead of being guessed away, and a
 * `category` of "trial" marks one-time credit offers.
 */
export function normalizeHub(data: HubData): Provider[] {
  const out: Provider[] = [];
  for (const raw of data.providers) {
    const name = cleanText(raw.name);
    if (!name) continue;
    if (raw.is_text_llm !== true) continue;
    if (raw.openai_compatible !== true) continue;
    const baseUrl = normalizeBaseUrl(raw.openai_base_url);
    if (!baseUrl || !isUsableBaseUrl(baseUrl)) continue;

    const models = uniqueStrings((Array.isArray(raw.models_free) ? raw.models_free : []).map((model) => cleanText(model)));
    const notes = uniqueStrings([cleanText(raw.free_tier), cleanText(raw.notes), hubExpiresNote(raw.expires)]).join(" · ");
    const cardRequired = raw.card_required === true ? true : raw.card_required === false ? false : null;
    const probeStatus = cleanText(raw.probe_status);

    out.push(
      makeProvider({
        name,
        baseUrl,
        keysUrl: normalizeWebUrl(raw.keys_url),
        docsUrl: normalizeWebUrl(raw.docs_url) || normalizeWebUrl(raw.playground_url),
        models,
        rateLimits: cleanRateLimit(raw.rate_limits),
        notes,
        status: probeStatus === "live" || probeStatus === "auth-ok" ? "Operational" : "",
        sources: ["free-llm-api-hub"],
        aliases: [...nameKeys(name), normalizeName(cleanText(raw.slug))],
        freeModelsCount: models.length,
        creditCard: cardRequired === true ? "Yes" : cardRequired === false ? "No" : "",
        cardRequired,
        phoneRequired: raw.phone_required === true ? true : null,
        category: cleanText(raw.category),
      }),
    );
  }
  return out;
}

function makeProvider(input: {
  name: string;
  baseUrl: string;
  keysUrl: string;
  docsUrl?: string;
  websiteUrl?: string;
  models: string[];
  modelDetails?: ModelDetail[];
  rateLimits?: string;
  notes?: string;
  status?: string;
  sources: SourceName[];
  aliases: string[];
  freeModelsCount?: number | null;
  maxContext?: number | null;
  protocols?: string[];
  creditCard?: string;
  country?: string;
  openAiBaseUrl?: string;
  cardRequired?: boolean | null;
  phoneRequired?: boolean | null;
  category?: string;
}): Provider {
  return {
    id: slugify(input.name),
    name: input.name,
    baseUrl: input.baseUrl,
    keysUrl: input.keysUrl,
    docsUrl: input.docsUrl || "",
    websiteUrl: input.websiteUrl || originOf(input.baseUrl) || originOf(input.keysUrl),
    models: uniqueStrings(input.models),
    requiresKey: true,
    rateLimits: input.rateLimits || "",
    notes: input.notes || "",
    status: input.status || "",
    sources: input.sources,
    aliases: uniqueStrings(input.aliases),
    modelDetails: input.modelDetails?.length ? input.modelDetails : uniqueStrings(input.models).map((id) => ({ id })),
    freeModelsCount: input.freeModelsCount ?? null,
    maxContext: input.maxContext ?? null,
    protocols: uniqueStrings(input.protocols || []),
    creditCard: input.creditCard || "",
    importable: false,
    importBlockedReason: "",
    country: input.country || "",
    openAiBaseUrl: input.openAiBaseUrl || "",
    iconUrl: "",
    cardRequired: input.cardRequired ?? null,
    phoneRequired: input.phoneRequired ?? null,
    category: input.category || "",
    endsOn: "",
  };
}

export function parseFreeLlmData(raw: string | unknown): FreeLlmData {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch (error) {
      throw new Error(`Free-LLM catalog.json is not valid JSON: ${errorMessage(error)}`);
    }
  }
  if (!data || typeof data !== "object" || !Array.isArray((data as { providers?: unknown }).providers)) {
    throw new Error("Free-LLM catalog.json has no providers array");
  }
  const obj = data as { generated_at?: unknown; updated_at?: unknown; schema_version?: unknown; providers: unknown[] };
  return {
    generated: cleanText(obj.generated_at),
    updatedAt: cleanText(obj.updated_at),
    schemaVersion: Number(obj.schema_version) || 0,
    providers: obj.providers.filter((item): item is FreeLlmProviderRaw => Boolean(item) && typeof item === "object"),
  };
}

function cleanFreeLlmLimit(value: unknown): string {
  const text = cleanRateLimit(value);
  // The catalog writes "See provider" where it has no figure.
  return /^see provider$/i.test(text) ? "" : text;
}

/**
 * Normalizes the nejib1/Free-LLM catalog (schema_version 2).
 *
 * A row is taken only when it is something this page can honestly offer:
 *
 * - `verified` is true — the catalog's own flag that the row was checked
 *   against the provider's official page. An unverified row is a claim,
 *   not a confirmed free tier, so it is not loaded at all.
 * - it is not `Local`: those are apps the reader hosts themselves.
 * - it is OpenAI-compatible with a usable https endpoint.
 * - it lists at least one chat model. The catalog also carries embedding,
 *   rerank and image models, which Magpie cannot chat with.
 *
 * The catalog's key page is its own provider page (free-llm.com/provider/…)
 * rather than the provider's, so it is not used: the key link falls back to
 * the provider's own website, which is where a key is actually issued.
 */
export function normalizeFreeLlm(data: FreeLlmData): Provider[] {
  const out: Provider[] = [];
  for (const raw of data.providers) {
    const name = cleanText(raw.name);
    if (!name) continue;
    if (raw.type === "Local") continue;
    if (raw.verified !== true) continue;
    if (raw.openai_compatible !== true) continue;
    const baseUrl = normalizeBaseUrl(raw.openai_base_url || raw.base_url);
    if (!baseUrl || !isUsableBaseUrl(baseUrl)) continue;

    const modelsRaw = Array.isArray(raw.models) ? (raw.models as FreeLlmModelRaw[]) : [];
    const models = uniqueStrings(
      modelsRaw
        // A model's id is what the API is asked for; where the catalog left it
        // empty, its key carries the id instead.
        .filter((model) => model && typeof model === "object" && /\bchat\b/i.test(cleanText(model.kind)))
        .map((model) => cleanText(model.id) || cleanText(model.key)),
    );
    if (!models.length) continue;

    const trial = raw.free_tier === "trial_credits" || raw.category === "trial_credit";
    const credits = cleanText(raw.credits);
    const signup = cleanText(raw.signup_requirement);
    // The sign-up requirement is one of four values. A card is a card; a
    // plain registration, or no sign-up at all, says no card is wanted;
    // phone verification alone leaves the card question open.
    const cardRequired =
      signup === "credit_card" ? true : signup === "registration" || signup === "no" ? false : null;

    out.push(
      makeProvider({
        name,
        baseUrl,
        keysUrl: "",
        websiteUrl: normalizeWebUrl(raw.website),
        models,
        rateLimits: uniqueStrings([cleanFreeLlmLimit(raw.rate_limit), cleanFreeLlmLimit(raw.daily_limit)]).join("; "),
        notes: credits ? `Trial credit: ${credits}.` : "",
        sources: ["free-llm"],
        aliases: [...nameKeys(name), normalizeName(cleanText(raw.slug))],
        freeModelsCount: models.length,
        creditCard: cardRequired === true ? "Yes" : cardRequired === false ? "No" : "",
        cardRequired,
        phoneRequired: signup === "phone_verification" ? true : null,
        category: trial ? "trial" : "ongoing",
      }),
    );
  }
  return out;
}
