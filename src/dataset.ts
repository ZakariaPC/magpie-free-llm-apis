import type {
  FreeLlmData,
  HubData,
  OpenFreellmReadme,
  OpenFreellmStatus,
  Provider,
  Snapshot,
  SourceState,
} from "./types.ts";
import {
  DEFAULT_TIMEOUT_MS,
  SOURCE_URLS,
  fetchText,
  normalizeFreeLlm,
  normalizeHub,
  normalizeMnfst,
  normalizeOpenFreellm,
  parseFreeLlmData,
  parseHubData,
  parseMnfstData,
  parseMnfstReadme,
  parseOpenFreellmReadme,
  parseOpenFreellmStatus,
} from "./sources.ts";
import { EXTRA_PROVIDERS_PATH, loadExtraProviders } from "./extra.ts";
import { mergeProviders } from "./merge.ts";
import { applyFilters } from "./filters.ts";
import { applyInternationalRemaps } from "./remap.ts";
import { errorMessage } from "./util.ts";

export const DEFAULT_TTL_MS = 60 * 60 * 1000;

/**
 * Reads a source that has a fallback URL: the primary answer is used when
 * it parses, the fallback's only when the primary failed or did not parse.
 * The error names both when neither worked.
 */
function readWithFallback<T>(
  primary: PromiseSettledResult<string>,
  fallback: PromiseSettledResult<string>,
  parse: (raw: string) => T,
): { data: T | null; error: string } {
  let data: T | null = null;
  let error = "";
  if (primary.status === "fulfilled") {
    try {
      data = parse(primary.value);
    } catch (cause) {
      error = errorMessage(cause);
    }
  } else {
    error = errorMessage(primary.reason);
  }
  if (data) return { data, error: "" };
  if (fallback.status === "fulfilled") {
    try {
      return { data: parse(fallback.value), error: "" };
    } catch (cause) {
      return { data: null, error: error ? `${error}; fallback: ${errorMessage(cause)}` : errorMessage(cause) };
    }
  }
  return { data: null, error: error || errorMessage(fallback.reason) };
}

export interface SourceUrls {
  mnfst: string;
  mnfstReadme: string;
  openStatus: string;
  openReadme: string;
  hub: string;
  hubFallback: string;
  freellm: string;
  freellmFallback: string;
}

export interface DatasetStoreOptions {
  fetchImpl?: typeof fetch;
  ttlMs?: number;
  timeoutMs?: number;
  now?: () => number;
  urls?: Partial<SourceUrls>;
  /** Where the curated providers file lives; overridable for tests. */
  extraPath?: string;
}

export class DatasetStore {
  private readonly fetchImpl?: typeof fetch;
  private readonly ttlMs: number;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private readonly urls: SourceUrls;
  private readonly extraPath: string;
  private cache: Snapshot | null = null;
  private inflight: Promise<Snapshot> | null = null;

  constructor(options: DatasetStoreOptions = {}) {
    this.fetchImpl = options.fetchImpl;
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
    this.extraPath = options.extraPath ?? EXTRA_PROVIDERS_PATH;
    this.urls = {
      mnfst: options.urls?.mnfst ?? SOURCE_URLS.mnfst,
      mnfstReadme: options.urls?.mnfstReadme ?? SOURCE_URLS.mnfstReadme,
      openStatus: options.urls?.openStatus ?? SOURCE_URLS.openStatus,
      openReadme: options.urls?.openReadme ?? SOURCE_URLS.openReadme,
      hub: options.urls?.hub ?? SOURCE_URLS.hub,
      hubFallback: options.urls?.hubFallback ?? SOURCE_URLS.hubFallback,
      freellm: options.urls?.freellm ?? SOURCE_URLS.freellm,
      freellmFallback: options.urls?.freellmFallback ?? SOURCE_URLS.freellmFallback,
    };
  }

  get ttl(): number {
    return this.ttlMs;
  }

  peek(): Snapshot | null {
    return this.cache ? { ...this.cache, fromCache: true } : null;
  }

  async get(options: { refresh?: boolean } = {}): Promise<Snapshot> {
    const now = this.now();
    if (this.cache && !options.refresh && now - this.cache.fetchedAt < this.ttlMs) {
      return { ...this.cache, stale: false, fromCache: true };
    }
    if (this.inflight) {
      return this.inflight;
    }
    const pending = this.refresh().finally(() => {
      if (this.inflight === pending) this.inflight = null;
    });
    this.inflight = pending;
    return pending;
  }

  async refresh(): Promise<Snapshot> {
    const urls = this.urls;
    const fetchOptions = { timeoutMs: this.timeoutMs, fetchImpl: this.fetchImpl };

    // The four repositories are fetched in parallel. Each needs its public
    // files: mnfst's data.json plus its README (which lists the
    // OpenAI-compatible base URLs), open-free-llm-api's status.json plus
    // its README, free-llm-api-hub's providers.json, and Free-LLM's
    // catalog.json (each with its GitHub fallback, tried only when the
    // primary URL fails).
    const [
      mnfstResult,
      mnfstReadmeResult,
      openStatusResult,
      openReadmeResult,
      hubResult,
      hubFallbackResult,
      freellmResult,
      freellmFallbackResult,
    ] = await Promise.allSettled([
      fetchText(urls.mnfst, fetchOptions),
      fetchText(urls.mnfstReadme, fetchOptions),
      fetchText(urls.openStatus, fetchOptions),
      fetchText(urls.openReadme, fetchOptions),
      fetchText(urls.hub, fetchOptions),
      fetchText(urls.hubFallback, fetchOptions),
      fetchText(urls.freellm, fetchOptions),
      fetchText(urls.freellmFallback, fetchOptions),
    ]);

    const warnings: string[] = [];

    let mnfstReadme = null;
    if (mnfstReadmeResult.status === "fulfilled") {
      try {
        mnfstReadme = parseMnfstReadme(mnfstReadmeResult.value);
      } catch {
        // The README only adds the compatible base URLs; without it the
        // native ones are used.
      }
    }

    let mnfstProviders: Provider[] = [];
    let mnfstState: SourceState = { ok: false, url: urls.mnfst, count: 0 };
    if (mnfstResult.status === "fulfilled") {
      try {
        const parsed = parseMnfstData(mnfstResult.value);
        mnfstProviders = normalizeMnfst(parsed, mnfstReadme);
        mnfstState = {
          ok: true,
          url: urls.mnfst,
          count: mnfstProviders.length,
          ...(parsed.lastUpdated ? { updatedAt: parsed.lastUpdated } : {}),
        };
      } catch (error) {
        mnfstState = { ok: false, url: urls.mnfst, count: 0, error: errorMessage(error) };
      }
    } else {
      mnfstState = { ok: false, url: urls.mnfst, count: 0, error: errorMessage(mnfstResult.reason) };
    }
    if (!mnfstState.ok) {
      warnings.push(`awesome-free-llm-apis (mnfst) could not be loaded: ${mnfstState.error}`);
    }

    let openStatus: OpenFreellmStatus | null = null;
    let openReadme: OpenFreellmReadme | null = null;
    let openStatusError = "";
    let openReadmeError = "";

    if (openStatusResult.status === "fulfilled") {
      try {
        openStatus = parseOpenFreellmStatus(openStatusResult.value);
      } catch (error) {
        openStatusError = errorMessage(error);
      }
    } else {
      openStatusError = errorMessage(openStatusResult.reason);
    }

    if (openReadmeResult.status === "fulfilled") {
      try {
        openReadme = parseOpenFreellmReadme(openReadmeResult.value);
      } catch (error) {
        openReadmeError = errorMessage(error);
      }
    } else {
      openReadmeError = errorMessage(openReadmeResult.reason);
    }

    const openProviders = openStatus || openReadme ? normalizeOpenFreellm(openStatus, openReadme) : [];
    const openOk = Boolean(openStatus || openReadme);
    const openUpdatedAt = openStatus?.catalog_updated_at || openStatus?.generated_at || "";
    let openError = "";
    if (!openOk) {
      const parts = [
        openStatusError ? `status.json: ${openStatusError}` : "",
        openReadmeError ? `README.md: ${openReadmeError}` : "",
      ].filter(Boolean);
      openError = parts.join("; ") || "unavailable";
      warnings.push(`awesome-freellm-apis could not be loaded: ${openError}`);
    } else {
      if (openStatusError) {
        warnings.push(
          `awesome-freellm-apis status.json could not be loaded: ${openStatusError} (using README.md only)`,
        );
      }
      if (openReadmeError) {
        warnings.push(
          `awesome-freellm-apis README.md could not be loaded: ${openReadmeError} (model lists may be incomplete)`,
        );
      }
    }

    const openState: SourceState = {
      ok: openOk,
      url: urls.openStatus,
      count: openProviders.length,
      ...(openUpdatedAt ? { updatedAt: openUpdatedAt } : {}),
      ...(openOk ? {} : { error: openError }),
    };

    // free-llm-api-hub: the published API first, its GitHub fallback only
    // when that fails. Either one alone is enough.
    const hub = readWithFallback(hubResult, hubFallbackResult, parseHubData);
    let hubData: HubData | null = hub.data;
    let hubError = hub.error;

    let hubProviders: Provider[] = [];
    let hubOk = false;
    if (hubData) {
      try {
        hubProviders = normalizeHub(hubData);
        hubOk = true;
      } catch (error) {
        hubError = errorMessage(error);
      }
    }
    const hubState: SourceState = {
      ok: hubOk,
      url: urls.hub,
      count: hubProviders.length,
      ...(hubData?.generated ? { updatedAt: hubData.generated } : {}),
      ...(hubOk ? {} : { error: hubError || "unavailable" }),
    };
    if (!hubOk) {
      warnings.push(`free-llm-api-hub could not be loaded: ${hubState.error}`);
    }

    // Free-LLM: the live catalog first, its CDN copy only when that fails.
    const freellm = readWithFallback(freellmResult, freellmFallbackResult, parseFreeLlmData);
    let freellmData: FreeLlmData | null = freellm.data;
    let freellmError = freellm.error;

    let freellmProviders: Provider[] = [];
    let freellmOk = false;
    if (freellmData) {
      try {
        freellmProviders = normalizeFreeLlm(freellmData);
        freellmOk = true;
      } catch (error) {
        freellmError = errorMessage(error);
      }
    }
    const freellmUpdatedAt = freellmData?.updatedAt || freellmData?.generated || "";
    const freellmState: SourceState = {
      ok: freellmOk,
      url: urls.freellm,
      count: freellmProviders.length,
      ...(freellmUpdatedAt ? { updatedAt: freellmUpdatedAt } : {}),
      ...(freellmOk ? {} : { error: freellmError || "unavailable" }),
    };
    if (!freellmOk) {
      warnings.push(`Free-LLM could not be loaded: ${freellmState.error}`);
    }

    // The curated local file is merged first so its manual notes and
    // endpoints win over what the live sources say about the same provider.
    // The international remaps run per group before the merge, so a
    // remapped card (Z.ai's bigmodel.cn listing becoming api.z.ai) dedupes
    // with the international entry the hub already lists.
    const extra = loadExtraProviders(this.extraPath);
    if (extra.error) warnings.push(extra.error);

    const listed = mergeProviders(
      applyInternationalRemaps(extra.providers),
      applyInternationalRemaps(mnfstProviders),
      applyInternationalRemaps(openProviders),
      applyInternationalRemaps(hubProviders),
    );
    // Free-LLM is merged in a second pass, so that what it adds to a
    // provider another list already covers stays additive. Its sign-up
    // flags describe the listing it read — sometimes the mainland one — so
    // they only apply to a provider it introduces itself: a card that
    // existed keeps its own phone flag.
    const listedPhone = new Map(listed.map((provider) => [provider.id, provider.phoneRequired]));
    const merged = mergeProviders(listed, applyInternationalRemaps(freellmProviders));
    for (const provider of merged) {
      if (listedPhone.has(provider.id)) provider.phoneRequired = listedPhone.get(provider.id) ?? null;
    }
    // Providers that are mainland-China-only, that need a payment card for
    // their free tier, whose free tier no longer exists, or that have
    // nothing actionable at all (no endpoint to add and no page to open)
    // are left out of the list the page shows.
    const filtered = applyFilters(merged, this.now());
    const providers = filtered.kept;
    const finishedAt = this.now();
    const snapshot: Snapshot = {
      providers,
      updatedAt: new Date(finishedAt).toISOString(),
      fetchedAt: finishedAt,
      stale: false,
      fromCache: false,
      warnings,
      sources: { mnfst: mnfstState, openfreellm: openState, hub: hubState, freellm: freellmState },
      filtered: {
        chinaOnly: filtered.chinaOnly.map((provider) => provider.name),
        cardRequired: filtered.cardRequired.map((provider) => provider.name),
        unusable: filtered.unusable.map((provider) => provider.name),
        retired: filtered.retired.map((provider) => provider.name),
      },
      excluded: filtered.excluded,
    };

    if (!mnfstState.ok && !openState.ok && !hubState.ok && !freellmState.ok) {
      if (this.cache) {
        const cachedAt = new Date(this.cache.fetchedAt).toISOString();
        return {
          ...this.cache,
          stale: true,
          fromCache: true,
          warnings: [...warnings, `Showing cached data from ${cachedAt}.`],
        };
      }
      // Do not cache a total failure: the next open/refresh retries at once.
      return snapshot;
    }

    this.cache = snapshot;
    return snapshot;
  }
}
