import type { Provider } from "./types.ts";
import { normalizeName, slugify } from "./util.ts";

/**
 * A provider Magpie already has, as the page's `providers:list` read gives
 * it. Magpie's page read exposes `id` and `name` only; a newer host or a
 * test may also give a base URL. Everything else is ignored.
 */
export interface InstalledProvider {
  id: string;
  name: string;
  baseUrl: string;
}

export type InstalledMatchKind = "id" | "baseUrl" | "name";

export interface InstalledMatch {
  kind: InstalledMatchKind;
  item: InstalledProvider;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    const found = text(value);
    if (found) return found;
  }
  return "";
}

/**
 * The base URL a host may report for an installed provider, whichever
 * field name its `providers:list` answer uses. An endpoint object such as
 * `{chat: "https://…"}` is read too.
 */
function installedBaseUrl(raw: Record<string, unknown>): string {
  const api = raw.api;
  const endpoints = raw.endpoints;
  return firstString(
    raw.baseUrl,
    raw.baseURL,
    raw.base_url,
    raw.chat,
    typeof api === "string" ? api : api && typeof api === "object" ? (api as Record<string, unknown>).chat : undefined,
    endpoints && typeof endpoints === "object"
      ? (endpoints as Record<string, unknown>).chat ?? (endpoints as Record<string, unknown>).openai
      : undefined,
  );
}

/**
 * Normalizes what a bridge read gave into installed providers. Anything
 * without an id or a name is skipped: Magpie's own read always has both.
 */
export function normalizeInstalledProviders(raw: unknown): InstalledProvider[] {
  if (!Array.isArray(raw)) return [];
  const out: InstalledProvider[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const id = text(item.id);
    const name = text(item.name);
    if (!id && !name) continue;
    out.push({
      id: id.slice(0, 100),
      name: name.slice(0, 120),
      baseUrl: installedBaseUrl(item).slice(0, 500),
    });
    if (out.length >= 5000) break;
  }
  return out;
}

/**
 * A provider id as Magpie makes it: lower-case letters, digits and single
 * hyphens. Comparing the slug rather than the raw string catches an id a
 * hand-written link left as `xKiro` or `Agnes AI`.
 */
export function canonicalId(value: unknown): string {
  return slugify(text(value));
}

/**
 * A base URL normalized for comparison: its origin plus its path, with the
 * trailing slashes and case ignored. `https://api.example.com/v1/` and
 * `HTTPS://API.EXAMPLE.COM/v1` are the same provider endpoint.
 */
export function comparableBaseUrl(value: unknown): string {
  const raw = text(value);
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.username || url.password) return "";
    const path = url.pathname.replace(/\/+$/, "").toLowerCase();
    return `${url.origin.toLowerCase()}${path}`;
  } catch {
    return "";
  }
}

function providerId(provider: Provider): string {
  return canonicalId(provider.id || provider.name);
}

function providerNameKeys(provider: Provider): string[] {
  const values = [provider.name, provider.id, ...(Array.isArray(provider.aliases) ? provider.aliases : [])];
  const keys = new Set<string>();
  for (const value of values) {
    const key = normalizeName(String(value ?? ""));
    if (key) keys.add(key);
  }
  return [...keys];
}

/**
 * Whether Magpie already has this provider, and how it was recognized:
 * by canonical id, by normalized base URL, or by its canonical name/alias
 * (the only identity an older Magpie's `providers:list` gives besides id).
 *
 * The base URL is checked when a host reports one; Magpie's current page
 * read does not, so id and name carry the check there (the page shows that
 * limit rather than pretending a URL comparison happened).
 */
export function matchInstalledProvider(
  provider: Provider,
  installed: InstalledProvider[],
): InstalledMatch | null {
  if (!installed.length) return null;

  const wantedId = providerId(provider);
  const wantedBase = comparableBaseUrl(provider.baseUrl) || comparableBaseUrl(provider.openAiBaseUrl);
  for (const item of installed) {
    if (wantedBase) {
      const installedBase = comparableBaseUrl(item.baseUrl);
      if (installedBase && installedBase === wantedBase) return { kind: "baseUrl", item };
    }
    if (wantedId && canonicalId(item.id) === wantedId) return { kind: "id", item };
  }

  const wantedNames = new Set(providerNameKeys(provider));
  if (!wantedNames.size) return null;
  for (const item of installed) {
    const keys = [normalizeName(item.name), normalizeName(item.id)].filter(Boolean);
    if (keys.some((key) => wantedNames.has(key))) return { kind: "name", item };
  }
  return null;
}

export interface CopyIdentity {
  id: string;
  name: string;
}

/**
 * A provider id and display name that are not taken in Magpie: `<id>-2`,
 * `<Name> 2`, then -3, -4 and so on. Importing with them creates a separate
 * provider entry; Magpie's import saves by id and a taken id would replace
 * the existing provider (and its keys) instead.
 */
export function nextCopyIdentity(provider: Provider, installed: InstalledProvider[]): CopyIdentity {
  const usedIds = new Set<string>();
  const usedNames = new Set<string>();
  for (const item of installed) {
    const id = canonicalId(item.id);
    if (id) usedIds.add(id);
    const name = normalizeName(item.name);
    if (name) usedNames.add(name);
  }

  const baseId = providerId(provider) || "provider";
  const baseName = text(provider.name) || provider.id || "Provider";
  for (let n = 2; n <= 999; n++) {
    const id = `${baseId}-${n}`;
    const name = `${baseName} ${n}`.slice(0, 80);
    if (!usedIds.has(id) && !usedNames.has(normalizeName(name))) return { id, name };
  }
  // A provider with 998 copies already is not a case worth supporting;
  // this keeps the return type honest instead of sending a duplicate id.
  return { id: `${baseId}-${Date.now()}`, name: `${baseName} copy`.slice(0, 80) };
}

/**
 * Whether the host's `providers:list` answer includes a base URL for at
 * least one provider. Magpie's current read gives ids and names only, so
 * this tells the page whether a URL comparison actually ran.
 */
export function installedHasBaseUrls(installed: InstalledProvider[]): boolean {
  return installed.some((item) => comparableBaseUrl(item.baseUrl) !== "");
}
