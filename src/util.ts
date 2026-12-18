const DOMAIN_SUFFIXES = new Set(["io", "ai", "chat", "com", "app", "hq"]);
const SUBDOMAIN_PREFIXES = new Set([
  "api",
  "open",
  "proxy",
  "integrate",
  "oai",
  "llm",
  "console",
  "platform",
  "app",
  "cloud",
  "gateway",
]);

export function cleanText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

export function uniqueStrings(values: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = String(raw ?? "").trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

export function normalizeName(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function nameKeys(name: string): string[] {
  const keys = new Set<string>();
  const add = (value: string) => {
    const key = normalizeName(value);
    if (key) keys.add(key);
  };
  add(name);
  add(name.replace(/\([^)]*\)/g, " "));
  for (const match of name.matchAll(/\(([^)]+)\)/g)) add(match[1]);
  for (const key of [...keys]) {
    const parts = key.split(" ");
    if (parts.length > 1 && DOMAIN_SUFFIXES.has(parts[parts.length - 1])) {
      add(parts.slice(0, -1).join(" "));
    }
  }
  return [...keys];
}

export function slugify(name: string): string {
  const slug = normalizeName(name).replace(/\s+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);
  return slug || "provider";
}

export function normalizeBaseUrl(raw: unknown): string {
  const text = cleanText(raw);
  if (!text) return "";
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.username || url.password) return "";
    url.hash = "";
    url.search = "";
    // URL encodes { and } in paths; providers such as Cloudflare use an
    // {account_id} placeholder that should stay readable and editable.
    let href = url.href.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
    href = href.replace(/\/+$/, "");
    return href;
  } catch {
    return "";
  }
}

export function normalizeWebUrl(raw: unknown): string {
  const text = cleanText(raw);
  if (!text) return "";
  try {
    const url = new URL(text);
    if (url.protocol !== "https:") return "";
    if (url.username || url.password) return "";
    return url.href;
  } catch {
    return "";
  }
}

export function safeExternalUrl(raw: string): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Whether a value is a plain https URL with no credentials. */
export function isHttpsUrl(raw: string): boolean {
  return safeExternalUrl(raw) !== null;
}

/** The first value that is a plain https URL, or "". */
export function firstHttpsUrl(...values: Array<string | undefined | null>): string {
  for (const value of values) {
    if (typeof value === "string" && isHttpsUrl(value)) return value;
  }
  return "";
}

export function originOf(url: string): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return "";
  }
}

export function baseUrlKey(url: string): string {
  return normalizeBaseUrl(url).toLowerCase();
}

export function domainKey(url: string): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    const labels = parsed.hostname.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
    while (labels.length > 2 && SUBDOMAIN_PREFIXES.has(labels[0])) labels.shift();
    return labels.join(".");
  } catch {
    return "";
  }
}

export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "::1") return true;
  if (/^127\./.test(host)) return true;
  if (/^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  return false;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? "unknown error");
}
