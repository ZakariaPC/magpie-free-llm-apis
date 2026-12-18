import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatasetStore, type SourceUrls } from "./dataset.ts";
import { buildImportLink } from "./import-link.ts";
import { matchInstalledProvider, nextCopyIdentity, normalizeInstalledProviders, type InstalledProvider } from "./installed.ts";
import { openExternal, type OpenResult } from "./open.ts";
import { errorMessage, safeExternalUrl } from "./util.ts";

export const PLUGIN_NAME = "magpie-free-llm-apis";
export const DEFAULT_PORT = 3498;

const UI_DIR = fileURLToPath(new URL("../ui/", import.meta.url));

const STATIC = new Map<string, { file: string; type: string }>([
  ["/app.js", { file: "app.js", type: "text/javascript; charset=utf-8" }],
  ["/style.css", { file: "style.css", type: "text/css; charset=utf-8" }],
  ["/bridge.js", { file: "bridge.js", type: "text/javascript; charset=utf-8" }],
  ["/icon.svg", { file: "icon.svg", type: "image/svg+xml; charset=utf-8" }],
]);

const uiCache = new Map<string, Buffer>();

async function readUiFile(file: string): Promise<Buffer> {
  const cached = uiCache.get(file);
  if (cached) return cached;
  const body = await readFile(UI_DIR + file);
  uiCache.set(file, body);
  return body;
}

let cachedVersion = "";
function version(): string {
  if (cachedVersion) return cachedVersion;
  try {
    const raw = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: unknown };
    cachedVersion = typeof raw.version === "string" ? raw.version : "0";
  } catch {
    cachedVersion = "0";
  }
  return cachedVersion;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Opener = (url: string) => Promise<OpenResult> | OpenResult;

export interface StartServerOptions {
  port?: number;
  ttlMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  opener?: Opener;
  urls?: Partial<SourceUrls>;
  extraPath?: string;
  now?: () => number;
}

export interface ServerInfo {
  port: number;
  token: string;
  url: string;
  reused: boolean;
  store: DatasetStore;
  close: () => Promise<void>;
}

function escHtml(value: unknown): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function allowedHost(host: string, port: number): boolean {
  const value = String(host || "").toLowerCase();
  return (
    value === `127.0.0.1:${port}` ||
    value === `localhost:${port}` ||
    value === `[::1]:${port}`
  );
}

function allowedOrigin(origin: string | undefined, port: number): boolean {
  if (!origin || origin === "null") return true;
  return (
    origin === `http://127.0.0.1:${port}` ||
    origin === `http://localhost:${port}` ||
    origin === `http://[::1]:${port}`
  );
}

function tokenMatches(req: IncomingMessage, token: string): boolean {
  const raw = req.headers["x-free-apis-token"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !token) return false;
  const given = Buffer.from(String(value));
  const expected = Buffer.from(token);
  if (given.length !== expected.length) return false;
  try {
    return timingSafeEqual(given, expected);
  } catch {
    return false;
  }
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  if (res.headersSent) return;
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function applyCors(req: IncomingMessage, res: ServerResponse, preflight = false): void {
  if (req.headers.origin !== "null") return;
  res.setHeader("Access-Control-Allow-Origin", "null");
  res.setHeader("Vary", "Origin");
  if (preflight) {
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "content-type, x-free-apis-token");
    res.setHeader("Access-Control-Max-Age", "600");
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    size += buffer.length;
    // The import body may carry the page's providers:list result (ids,
    // names and, on a host that gives them, base URLs), so it has more
    // room than the other small JSON bodies.
    if (size > 256 * 1024) throw new HttpError(413, "request body too large");
    chunks.push(buffer);
  }
  if (!size) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new HttpError(400, "invalid JSON body");
  }
}

function parseTokens(raw: string | null): Record<string, string> {
  if (!raw) return {};
  try {
    const value = JSON.parse(Buffer.from(raw, "base64").toString("utf8")) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out: Record<string, string> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (/^[a-z0-9-]{1,40}$/i.test(key) && typeof item === "string" && item.length <= 160) {
        out[key] = item;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function sanitizeLang(raw: string | null): string {
  const value = String(raw || "").trim();
  return /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(value) ? value.slice(0, 12) : "en";
}

async function renderAppHtml(url: URL, token: string): Promise<string> {
  const template = (await readUiFile("app.html")).toString("utf8");
  const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";
  const lang = sanitizeLang(url.searchParams.get("lang"));
  const tokens = parseTokens(url.searchParams.get("tokens"));
  const title = lang.toLowerCase().startsWith("zh") ? "免费 API" : "Free APIs";
  return template
    .replaceAll("__FREE_APIS_TOKEN__", escHtml(token))
    .replaceAll("__FREE_APIS_THEME__", escHtml(theme))
    .replaceAll("__FREE_APIS_LANG__", escHtml(lang))
    .replaceAll("__FREE_APIS_TOKENS__", escHtml(JSON.stringify(tokens)))
    .replaceAll("__FREE_APIS_TITLE__", escHtml(title));
}

function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

async function probeExisting(port: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: controller.signal });
      if (!res.ok) {
        try {
          await res.body?.cancel?.();
        } catch {
          // ignore
        }
        return false;
      }
      const body = (await res.json().catch(() => null)) as { name?: string } | null;
      return Boolean(body && body.name === PLUGIN_NAME);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return false;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function startServer(options: StartServerOptions = {}): Promise<ServerInfo> {
  const requestedPort = Number(options.port);
  const port = Number.isInteger(requestedPort) && requestedPort >= 0 && requestedPort <= 65535 ? requestedPort : DEFAULT_PORT;
  const token = randomBytes(24).toString("base64url");
  const store = new DatasetStore({
    fetchImpl: options.fetchImpl,
    ttlMs: options.ttlMs,
    timeoutMs: options.timeoutMs,
    urls: options.urls,
    extraPath: options.extraPath,
    now: options.now,
  });
  const opener: Opener = options.opener ?? openExternal;
  let boundPort = port;

  const openSafely = async (url: string): Promise<OpenResult> => {
    try {
      const result = await opener(url);
      if (!result || typeof result !== "object") return { ok: true };
      return { ok: Boolean(result.ok), ...(result.error ? { error: String(result.error) } : {}) };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    }
  };

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const host = String(req.headers.host || "");
      if (!allowedHost(host, boundPort)) {
        sendJson(res, 403, { error: "invalid host" });
        return;
      }
      const url = new URL(req.url || "/", `http://${host}`);
      const path = url.pathname;
      const method = (req.method || "GET").toUpperCase();

      if (path === "/healthz") {
        sendJson(res, 200, { ok: true, name: PLUGIN_NAME, version: version() });
        return;
      }

      if (method === "OPTIONS") {
        if (path === "/api/providers" || path === "/api/open" || path === "/api/import") {
          if (!allowedOrigin(req.headers.origin, boundPort)) {
            sendJson(res, 403, { error: "invalid origin" });
            return;
          }
          applyCors(req, res, true);
          res.writeHead(204, { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
          res.end();
          return;
        }
        sendJson(res, 405, { error: "method not allowed" });
        return;
      }

      if (path === "/") {
        if (method !== "GET" && method !== "HEAD") {
          sendJson(res, 405, { error: "method not allowed" });
          return;
        }
        if (!allowedOrigin(req.headers.origin, boundPort)) {
          sendJson(res, 403, { error: "invalid origin" });
          return;
        }
        const html = await renderAppHtml(url, token);
        const own = `http://127.0.0.1:${boundPort} http://localhost:${boundPort}`;
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": Buffer.byteLength(html),
          "Cache-Control": "no-store",
          // The provider marks are Google's favicon service, which
          // redirects to one of its picture hosts (t0…t3.gstatic.com), so
          // the whole gstatic set is allowed for pictures.
          "Content-Security-Policy": `default-src 'self' ${own}; script-src 'self' ${own}; style-src 'self' 'unsafe-inline' ${own}; img-src 'self' data: ${own} https://www.google.com https://*.gstatic.com; connect-src 'self' ${own}; base-uri 'none'; form-action 'none'`,
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        });
        res.end(method === "HEAD" ? undefined : html);
        return;
      }

      if (path === "/api/providers") {
        if (method !== "GET" && method !== "HEAD") {
          sendJson(res, 405, { error: "method not allowed" });
          return;
        }
        applyCors(req, res);
        if (!allowedOrigin(req.headers.origin, boundPort)) {
          sendJson(res, 403, { error: "invalid origin" });
          return;
        }
        if (!tokenMatches(req, token)) {
          sendJson(res, 401, { error: "missing or invalid token" });
          return;
        }
        const refresh = url.searchParams.get("refresh") === "1" || url.searchParams.get("refresh") === "true";
        const snapshot = await store.get({ refresh });
        sendJson(res, 200, snapshot);
        return;
      }

      if (path === "/api/open") {
        if (method !== "POST") {
          sendJson(res, 405, { error: "method not allowed" });
          return;
        }
        applyCors(req, res);
        if (!allowedOrigin(req.headers.origin, boundPort)) {
          sendJson(res, 403, { error: "invalid origin" });
          return;
        }
        if (!tokenMatches(req, token)) {
          sendJson(res, 401, { error: "missing or invalid token" });
          return;
        }
        const body = await readJsonBody(req);
        const target = safeExternalUrl(typeof body.url === "string" ? body.url : "");
        if (!target) {
          sendJson(res, 400, { error: "url must be an https URL" });
          return;
        }
        const result = await openSafely(target);
        sendJson(res, 200, { ok: result.ok, ...(result.error ? { error: result.error } : {}) });
        return;
      }

      if (path === "/api/import") {
        if (method !== "POST") {
          sendJson(res, 405, { error: "method not allowed" });
          return;
        }
        applyCors(req, res);
        if (!allowedOrigin(req.headers.origin, boundPort)) {
          sendJson(res, 403, { error: "invalid origin" });
          return;
        }
        if (!tokenMatches(req, token)) {
          sendJson(res, 401, { error: "missing or invalid token" });
          return;
        }
        const body = await readJsonBody(req);
        const providerId = typeof body.providerId === "string" ? body.providerId.trim() : "";
        if (!providerId) {
          sendJson(res, 400, { error: "providerId is required" });
          return;
        }
        const snapshot = await store.get();
        const provider = snapshot.providers.find((item) => item.id === providerId);
        if (!provider) {
          sendJson(res, 404, { error: "provider not found" });
          return;
        }
        if (!provider.importable) {
          sendJson(res, 400, { error: provider.importBlockedReason || "provider cannot be imported" });
          return;
        }

        const installed: InstalledProvider[] = normalizeInstalledProviders(body.installed);
        const copy = body.mode === "copy" || body.copy === true;
        let link: string;
        try {
          if (copy) {
            // A copy gets a fresh id and display name so Magpie's import
            // adds a separate entry instead of replacing the existing
            // provider and its keys.
            const identity = nextCopyIdentity(provider, installed);
            link = buildImportLink(provider, identity);
          } else {
            const match = matchInstalledProvider(provider, installed);
            if (match) {
              sendJson(res, 409, {
                error:
                  "This provider is already in Magpie. Importing with the same id would replace it and its keys; use Add as copy for a separate entry.",
                match: match.kind,
                installed: match.item,
              });
              return;
            }
            link = buildImportLink(provider);
          }
        } catch (error) {
          sendJson(res, 400, { error: errorMessage(error) });
          return;
        }
        const result = await openSafely(link);
        sendJson(res, 200, {
          ok: result.ok,
          link,
          ...(copy ? { copy: true } : {}),
          ...(result.error ? { error: result.error } : {}),
        });
        return;
      }

      const staticFile = STATIC.get(path);
      if (staticFile) {
        if (method !== "GET" && method !== "HEAD") {
          sendJson(res, 405, { error: "method not allowed" });
          return;
        }
        const body = await readUiFile(staticFile.file);
        res.writeHead(200, {
          "Content-Type": staticFile.type,
          "Content-Length": body.length,
          "Cache-Control": "no-cache",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(method === "HEAD" ? undefined : body);
        return;
      }

      sendJson(res, 404, { error: "not found" });
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      if (!res.headersSent) sendJson(res, 500, { error: errorMessage(error) });
      else {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    }
  };

  const maxAttempts = port === 0 ? 1 : 16;
  let server: Server | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const candidate = createServer((req, res) => {
      void handler(req, res);
    });
    try {
      boundPort = await listen(candidate, port, "127.0.0.1");
      server = candidate;
      break;
    } catch (error) {
      lastError = error;
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code !== "EADDRINUSE") throw error;
      if (await probeExisting(port)) {
        return {
          port,
          token: "",
          url: `http://127.0.0.1:${port}/`,
          reused: true,
          store,
          close: async () => {},
        };
      }
      if (attempt === maxAttempts - 1) throw error;
      await delay(100);
    }
  }
  if (!server) throw lastError instanceof Error ? lastError : new Error("could not start service");

  const activeServer = server;
  return {
    port: boundPort,
    token,
    url: `http://127.0.0.1:${boundPort}/`,
    reused: false,
    store,
    close: () =>
      new Promise<void>((resolve, reject) => {
        try {
          activeServer.close((error) => (error ? reject(error) : resolve()));
          activeServer.closeAllConnections?.();
        } catch (error) {
          reject(error);
        }
      }),
  };
}
