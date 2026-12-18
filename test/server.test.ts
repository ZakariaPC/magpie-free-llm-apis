import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { request as httpRequest } from "node:http";
import { PLUGIN_NAME, startServer, type ServerInfo } from "../src/server.ts";
import type { OpenResult } from "../src/open.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const MNFST = fixture("mnfst-sample.json");
const STATUS = fixture("openfreellm-status-sample.json");
const README = fixture("openfreellm-readme-sample.md");
const MNFST_README = fixture("mnfst-readme-sample.md");
const HUB = fixture("hub-sample.json");
const FREELLM = fixture("freellm-sample.json");
const EXTRA = fileURLToPath(new URL("./fixtures/extra-sample.json", import.meta.url));

const URLS = {
  mnfst: "https://fixture.test/mnfst.json",
  mnfstReadme: "https://fixture.test/mnfst-README.md",
  openStatus: "https://fixture.test/status.json",
  openReadme: "https://fixture.test/README.md",
  hub: "https://fixture.test/hub.json",
  hubFallback: "https://fixture.test/hub-fallback.json",
  freellm: "https://fixture.test/freellm.json",
  freellmFallback: "https://fixture.test/freellm-fallback.json",
};

let fetchCalls = 0;
const fetchImpl = (async (input: string | URL | Request) => {
  fetchCalls += 1;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const body =
    url === URLS.mnfst ? MNFST
    : url === URLS.mnfstReadme ? MNFST_README
    : url === URLS.openStatus ? STATUS
    : url === URLS.openReadme ? README
    : url === URLS.hub || url === URLS.hubFallback ? HUB
    : url === URLS.freellm || url === URLS.freellmFallback ? FREELLM
    : "";
  if (!body) throw new Error(`unexpected URL ${url}`);
  return { ok: true, status: 200, statusText: "OK", body: null, text: async () => body } as unknown as Response;
}) as typeof fetch;

const opened: string[] = [];
let nextOpenResult: OpenResult = { ok: true };
const opener = async (url: string): Promise<OpenResult> => {
  opened.push(url);
  return nextOpenResult;
};

let info: ServerInfo;

beforeAll(async () => {
  info = await startServer({ port: 0, fetchImpl, opener, urls: URLS, extraPath: EXTRA });
});

afterAll(async () => {
  await info.close();
});

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { "x-free-apis-token": info.token, ...extra };
}

async function postJson(path: string, body: unknown, headers: Record<string, string> = authHeaders()) {
  return fetch(`${info.url}${path.replace(/^\//, "")}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function rawGet(port: number, path: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("service bootstrap and static UI", () => {
  test("healthz identifies the plugin for port reuse", async () => {
    const res = await fetch(`${info.url}healthz`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; name: string; version: string };
    expect(body.ok).toBe(true);
    expect(body.name).toBe(PLUGIN_NAME);
    expect(typeof body.version).toBe("string");
  });

  test("serves the UI with a per-start token and a strict CSP", async () => {
    const res = await fetch(info.url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const csp = res.headers.get("content-security-policy") || "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain(`http://127.0.0.1:${info.port}`);
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("script-src 'self'");
    // The provider marks come from Google's favicon service and its
    // picture hosts; nothing else may be fetched.
    expect(csp).toContain("img-src 'self' data:");
    expect(csp).toContain("https://www.google.com");
    expect(csp).toContain("https://*.gstatic.com");

    const html = await res.text();
    expect(html).toContain(`<meta name="free-apis-token" content="${info.token}">`);
    expect(html).toContain('<script src="bridge.js"></script>');
    expect(html).toContain('<script src="app.js"></script>');
    expect(html).toContain('<link rel="stylesheet" href="style.css">');
    expect(html).not.toContain('src="/');
  });

  test("embeds theme, language and tokens from the launcher query", async () => {
    const tokens = Buffer.from(JSON.stringify({ bg: "#fff", fg: "#111", bad_key: "x" }), "utf8").toString("base64");
    const res = await fetch(`${info.url}?theme=dark&lang=zh&tokens=${encodeURIComponent(tokens)}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<html lang="zh">');
    expect(html).toContain('<meta name="free-apis-theme" content="dark">');
    expect(html).toContain("<title>免费 API</title>");
    expect(html).toContain("&quot;bg&quot;:&quot;#fff&quot;");
  });

  test("serves static assets with safe content types", async () => {
    const css = await fetch(`${info.url}style.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");
    expect(await css.text()).toContain(".card");

    const js = await fetch(`${info.url}app.js`);
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("text/javascript");
    expect(await js.text()).toContain("api/providers");

    const bridge = await fetch(`${info.url}bridge.js`);
    expect(bridge.status).toBe(200);
    expect(await bridge.text()).toContain("window.magpie");

    const icon = await fetch(`${info.url}icon.svg`);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toContain("image/svg+xml");

    const missing = await fetch(`${info.url}missing`);
    expect(missing.status).toBe(404);
  });
});

describe("providers API", () => {
  test("rejects requests without the per-start token", async () => {
    const noToken = await fetch(`${info.url}api/providers`);
    expect(noToken.status).toBe(401);
    const wrong = await fetch(`${info.url}api/providers`, { headers: { "x-free-apis-token": "wrong" } });
    expect(wrong.status).toBe(401);
  });

  test("returns the merged dataset", async () => {
    const res = await fetch(`${info.url}api/providers`, { headers: authHeaders() });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      providers: Array<{ id: string; name: string; sources: string[]; baseUrl?: string }>;
      warnings: string[];
      updatedAt: string;
      fetchedAt: number;
      stale: boolean;
      fromCache: boolean;
      sources: {
        mnfst: { ok: boolean; count: number };
        openfreellm: { ok: boolean; count: number };
        hub: { ok: boolean; count: number };
        freellm: { ok: boolean; count: number };
      };
    };
    expect(body.providers.length).toBe(23);
    expect(body.warnings).toEqual([]);
    expect(Number.isNaN(Date.parse(body.updatedAt))).toBe(false);
    expect(typeof body.fetchedAt).toBe("number");
    expect(body.stale).toBe(false);
    expect(body.sources.mnfst.ok).toBe(true);
    expect(body.sources.mnfst.count).toBe(18);
    expect(body.sources.openfreellm.ok).toBe(true);
    expect(body.sources.openfreellm.count).toBe(23);
    expect(body.sources.hub.ok).toBe(true);
    expect(body.sources.hub.count).toBe(8);
    expect(body.sources.freellm.ok).toBe(true);
    // 21 rows in the sample: five the catalog has not verified, the Local
    // one and the one with no chat model are not loaded.
    expect(body.sources.freellm.count).toBe(14);
    expect(body.providers.find((provider) => provider.id === "groq")?.sources).toEqual([
      "mnfst",
      "open-free-llm-api",
      "free-llm-api-hub",
      "free-llm",
    ]);
    // The curated local provider is merged in beside the live sources.
    const xkiro = body.providers.find((provider) => provider.id === "xkiro");
    expect(xkiro?.sources).toEqual(["custom"]);
    expect(xkiro?.baseUrl).toBe("https://api.xkiro.com/v1");
    // A provider only Free-LLM lists carries that source alone.
    expect(body.providers.find((provider) => provider.id === "aethercomputee")?.sources).toEqual(["free-llm"]);
  });

  test("allows the sandboxed frame's opaque origin with CORS", async () => {
    const res = await fetch(`${info.url}api/providers`, {
      headers: authHeaders({ Origin: "null" }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("null");

    const preflight = await fetch(`${info.url}api/providers`, {
      method: "OPTIONS",
      headers: {
        Origin: "null",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "x-free-apis-token",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("null");
    expect(preflight.headers.get("access-control-allow-headers")).toContain("x-free-apis-token");
    expect(preflight.headers.get("access-control-allow-methods")).toContain("POST");
  });

  test("uses the cache unless refresh is requested", async () => {
    const before = fetchCalls;
    const cached = await fetch(`${info.url}api/providers`, { headers: authHeaders() });
    expect(cached.status).toBe(200);
    const cachedBody = (await cached.json()) as { fromCache: boolean };
    expect(cachedBody.fromCache).toBe(true);
    expect(fetchCalls).toBe(before);

    const refreshed = await fetch(`${info.url}api/providers?refresh=1`, { headers: authHeaders() });
    expect(refreshed.status).toBe(200);
    const refreshedBody = (await refreshed.json()) as { fromCache: boolean; providers: unknown[] };
    expect(refreshedBody.fromCache).toBe(false);
    expect(refreshedBody.providers.length).toBe(23);
    // Two files each for mnfst and open-free-llm-api, and a primary plus a
    // fallback URL for each of the hub and Free-LLM.
    expect(fetchCalls).toBe(before + 8);
  });

  test("rejects a foreign Host header", async () => {
    const res = await rawGet(info.port, "/healthz", { Host: "evil.example" });
    expect(res.status).toBe(403);
  });
});

describe("opening key pages and Magpie import", () => {
  test("opens an https key page with the system opener", async () => {
    const before = opened.length;
    const res = await postJson("/api/open", { url: "https://console.groq.com/keys" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(opened.length).toBe(before + 1);
    expect(opened[opened.length - 1]).toBe("https://console.groq.com/keys");
  });

  test("refuses non-https URLs and requests without a token", async () => {
    const before = opened.length;
    for (const url of ["http://example.com", "javascript:alert(1)", "file:///etc/passwd"]) {
      const res = await postJson("/api/open", { url });
      expect(res.status).toBe(400);
    }
    const unauthorized = await postJson("/api/open", { url: "https://example.com" }, {});
    expect(unauthorized.status).toBe(401);
    expect(opened.length).toBe(before);
  });

  test("reports an opener failure without crashing", async () => {
    nextOpenResult = { ok: false, error: "no browser" };
    try {
      const res = await postJson("/api/open", { url: "https://console.groq.com/keys" });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: false, error: "no browser" });
    } finally {
      nextOpenResult = { ok: true };
    }
  });

  test("starts the native magpie://import flow with prefilled fields", async () => {
    const before = opened.length;
    const res = await postJson("/api/import", { providerId: "groq" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; link: string };
    expect(body.ok).toBe(true);
    expect(body.link.startsWith("magpie://import?")).toBe(true);
    expect(opened.length).toBe(before + 1);
    expect(opened[opened.length - 1]).toBe(body.link);

    const link = new URL(body.link);
    expect(link.hostname).toBe("import");
    expect(link.searchParams.get("name")).toBe("Groq");
    expect(link.searchParams.get("id")).toBe("groq");
    expect(link.searchParams.get("chat")).toBe("https://api.groq.com/openai/v1");
    expect(link.searchParams.get("models")?.split(",")).toContain("openai/gpt-oss-120b");
    expect(link.searchParams.get("keys")).toBe("https://console.groq.com/keys");
    expect(body.link).toContain("&keys=https%3A%2F%2Fconsole.groq.com%2Fkeys");
  });

  test("refuses a direct import when the provider is already in Magpie", async () => {
    const before = opened.length;
    const byId = await postJson("/api/import", {
      providerId: "groq",
      installed: [{ id: "Groq", name: "Groq", baseUrl: "" }],
    });
    expect(byId.status).toBe(409);
    const byIdBody = (await byId.json()) as { error: string; match: string };
    expect(byIdBody.error).toContain("already in Magpie");
    expect(byIdBody.match).toBe("id");

    const byBase = await postJson("/api/import", {
      providerId: "groq",
      installed: [{ id: "my-groq", name: "My Groq", baseUrl: "HTTPS://API.GROQ.COM/openai/v1/" }],
    });
    expect(byBase.status).toBe(409);
    const byBaseBody = (await byBase.json()) as { match: string };
    expect(byBaseBody.match).toBe("baseUrl");
    expect(opened.length).toBe(before);
  });

  test("Add as copy imports a unique id and name without replacing the existing provider", async () => {
    const before = opened.length;
    const first = await postJson("/api/import", {
      providerId: "groq",
      mode: "copy",
      installed: [{ id: "groq", name: "Groq", baseUrl: "https://api.groq.com/openai/v1" }],
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { ok: boolean; link: string; copy: boolean };
    expect(firstBody.ok).toBe(true);
    expect(firstBody.copy).toBe(true);
    const firstLink = new URL(firstBody.link);
    expect(firstLink.searchParams.get("id")).toBe("groq-2");
    expect(firstLink.searchParams.get("name")).toBe("Groq 2");
    expect(firstLink.searchParams.get("keys")).toBe("https://console.groq.com/keys");

    const second = await postJson("/api/import", {
      providerId: "groq",
      mode: "copy",
      installed: [
        { id: "groq", name: "Groq", baseUrl: "" },
        { id: "groq-2", name: "Groq 2", baseUrl: "" },
      ],
    });
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { link: string };
    const secondLink = new URL(secondBody.link);
    expect(secondLink.searchParams.get("id")).toBe("groq-3");
    expect(secondLink.searchParams.get("name")).toBe("Groq 3");
    expect(opened.length).toBe(before + 2);
  });

  test("refuses providers that cannot be imported", async () => {
    const before = opened.length;
    const res = await postJson("/api/import", { providerId: "cloudflare-workers-ai" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("placeholder");
    expect(opened.length).toBe(before);

    const missing = await postJson("/api/import", { providerId: "does-not-exist" });
    expect(missing.status).toBe(404);

    const empty = await postJson("/api/import", {});
    expect(empty.status).toBe(400);
  });

  test("returns the import link for copying if the opener fails", async () => {
    nextOpenResult = { ok: false, error: "no handler" };
    try {
      const res = await postJson("/api/import", { providerId: "groq" });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; link: string; error: string };
      expect(body.ok).toBe(false);
      expect(body.error).toBe("no handler");
      expect(body.link.startsWith("magpie://import?")).toBe(true);
    } finally {
      nextOpenResult = { ok: true };
    }
  });
});

describe("port reuse", () => {
  test("a second host on the same port reuses the running service", async () => {
    const second = await startServer({ port: info.port, fetchImpl, opener, urls: URLS });
    expect(second.reused).toBe(true);
    expect(second.url).toBe(info.url);
    await second.close();
  });
});
