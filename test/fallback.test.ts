import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatasetStore, DEFAULT_TTL_MS } from "../src/dataset.ts";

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

type Route = string | Error | { status: number };

function makeFetch(routes: Record<string, Route>) {
  const counter = { calls: 0, byUrl: {} as Record<string, number> };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    counter.calls += 1;
    counter.byUrl[url] = (counter.byUrl[url] || 0) + 1;
    const route = routes[url];
    if (route === undefined) throw new Error(`unexpected URL ${url}`);
    if (route instanceof Error) throw route;
    if (typeof route === "object") {
      return {
        ok: false,
        status: route.status,
        statusText: route.status === 429 ? "Too Many Requests" : "Error",
        body: { cancel: async () => {} },
        text: async () => "",
      } as unknown as Response;
    }
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      body: null,
      text: async () => route,
    } as unknown as Response;
  }) as typeof fetch;
  return { fetchImpl, counter };
}

describe("graceful degradation", () => {
  test("renders the open-free-llm-api source when mnfst fails", async () => {
    const routes: Record<string, Route> = {
      [URLS.mnfst]: new Error("network down"),
      [URLS.mnfstReadme]: MNFST_README,
      [URLS.openStatus]: STATUS,
      [URLS.openReadme]: README,
      [URLS.hub]: HUB,
      [URLS.hubFallback]: HUB,
      [URLS.freellm]: FREELLM,
      [URLS.freellmFallback]: FREELLM,
    };
    const { fetchImpl } = makeFetch(routes);
    const store = new DatasetStore({ fetchImpl, urls: URLS, extraPath: EXTRA });
    const snapshot = await store.get();

    expect(snapshot.providers.length).toBe(21);
    expect(snapshot.providers.some((provider) => provider.name === "AxForge")).toBe(false);
    // The list still describes Mistral's free mode as free; the live check
    // in src/verified.ts retired it, with its reason kept.
    expect(snapshot.providers.some((provider) => provider.name === "Mistral AI")).toBe(false);
    expect(snapshot.filtered.retired).toContain("Mistral AI");
    expect(snapshot.excluded.find((item) => item.name === "Mistral AI")?.reason).toContain("2314");
    expect(snapshot.sources.mnfst.ok).toBe(false);
    expect(snapshot.sources.mnfst.error).toContain("network down");
    expect(snapshot.sources.openfreellm.ok).toBe(true);
    expect(snapshot.sources.hub.ok).toBe(true);
    expect(snapshot.sources.freellm.ok).toBe(true);
    expect(snapshot.providers.some((provider) => provider.id === "z-ai-zhipu-ai")).toBe(true);
    expect(snapshot.warnings.some((warning) => warning.includes("awesome-free-llm-apis"))).toBe(true);
  });

  test("renders the mnfst source when open-free-llm-api is rate-limited", async () => {
    const routes: Record<string, Route> = {
      [URLS.mnfst]: MNFST,
      [URLS.mnfstReadme]: MNFST_README,
      [URLS.openStatus]: { status: 429 },
      [URLS.openReadme]: { status: 429 },
      [URLS.hub]: HUB,
      [URLS.hubFallback]: HUB,
      [URLS.freellm]: FREELLM,
      [URLS.freellmFallback]: FREELLM,
    };
    const { fetchImpl } = makeFetch(routes);
    const store = new DatasetStore({ fetchImpl, urls: URLS, extraPath: EXTRA });
    const snapshot = await store.get();

    // The six free tiers mnfst alone still lists for LLM7.io are retired;
    // the six providers Free-LLM adds take their place in the count.
    expect(snapshot.providers.length).toBe(21);
    expect(snapshot.providers.some((provider) => provider.name === "AxForge")).toBe(false);
    expect(snapshot.providers.some((provider) => provider.name === "Mistral AI")).toBe(false);
    expect(snapshot.providers.some((provider) => provider.name === "Groq")).toBe(true);
    expect(snapshot.filtered.retired).toEqual(["LLM7.io"]);
    expect(snapshot.sources.mnfst.ok).toBe(true);
    expect(snapshot.sources.openfreellm.ok).toBe(false);
    expect(snapshot.sources.openfreellm.error).toContain("429");
    expect(snapshot.warnings.some((warning) => warning.includes("awesome-freellm-apis"))).toBe(true);
  });

  test("uses README.md alone when status.json fails", async () => {
    const routes: Record<string, Route> = {
      [URLS.mnfst]: new Error("offline"),
      [URLS.mnfstReadme]: MNFST_README,
      [URLS.openStatus]: new Error("status unavailable"),
      [URLS.openReadme]: README,
      [URLS.hub]: HUB,
      [URLS.hubFallback]: HUB,
      [URLS.freellm]: FREELLM,
      [URLS.freellmFallback]: FREELLM,
    };
    const { fetchImpl } = makeFetch(routes);
    const store = new DatasetStore({ fetchImpl, urls: URLS, extraPath: EXTRA });
    const snapshot = await store.get();

    expect(snapshot.providers.length).toBe(21);
    expect(snapshot.sources.openfreellm.ok).toBe(true);
    expect(snapshot.warnings.some((warning) => warning.includes("status.json"))).toBe(true);
    const nvidia = snapshot.providers.find((provider) => provider.name === "NVIDIA NIM");
    expect(nvidia?.baseUrl).toBe("https://integrate.api.nvidia.com/v1");
    expect(nvidia?.models).toContain("moonshotai/kimi-k3.1-pro");
    // The README alone still lists the retired free tiers; they stay out.
    expect(snapshot.filtered.retired).toEqual([
      "Chutes.ai",
      "Glhf.chat",
      "Grok (xAI)",
      "LLM7.io",
      "Mistral AI",
      "Ollama Cloud",
    ]);
  });

  test("returns an empty, uncached result when every source fails", async () => {
    const routes: Record<string, Route> = {
      [URLS.mnfst]: new Error("offline"),
      [URLS.mnfstReadme]: new Error("offline"),
      [URLS.openStatus]: new Error("offline"),
      [URLS.openReadme]: new Error("offline"),
      [URLS.hub]: new Error("offline"),
      [URLS.hubFallback]: new Error("offline"),
      [URLS.freellm]: new Error("offline"),
      [URLS.freellmFallback]: new Error("offline"),
    };
    const { fetchImpl, counter } = makeFetch(routes);
    const store = new DatasetStore({ fetchImpl, urls: URLS, extraPath: EXTRA });

    const first = await store.get();
    // Only the curated local file survives a total network failure.
    expect(first.providers.map((provider) => provider.id)).toEqual(["xkiro"]);
    expect(first.warnings.length).toBeGreaterThanOrEqual(3);
    expect(first.stale).toBe(false);
    // Four repositories, each read through its primary URL: eight requests.
    expect(counter.calls).toBe(8);

    routes[URLS.mnfst] = MNFST;
    routes[URLS.mnfstReadme] = MNFST_README;
    routes[URLS.openStatus] = STATUS;
    routes[URLS.openReadme] = README;
    routes[URLS.hub] = HUB;
    routes[URLS.hubFallback] = HUB;
    routes[URLS.freellm] = FREELLM;
    routes[URLS.freellmFallback] = FREELLM;
    const second = await store.get();
    expect(second.providers.length).toBe(23);
    expect(counter.calls).toBe(16);
  });
});

describe("cache and refresh", () => {
  test("serves from cache for one hour and forces refresh when asked", async () => {
    let now = 1_000_000;
    const routes: Record<string, Route> = {
      [URLS.mnfst]: MNFST,
      [URLS.mnfstReadme]: MNFST_README,
      [URLS.openStatus]: STATUS,
      [URLS.openReadme]: README,
      [URLS.hub]: HUB,
      [URLS.hubFallback]: HUB,
      [URLS.freellm]: FREELLM,
      [URLS.freellmFallback]: FREELLM,
    };
    const { fetchImpl, counter } = makeFetch(routes);
    const store = new DatasetStore({ fetchImpl, urls: URLS, extraPath: EXTRA, now: () => now, ttlMs: DEFAULT_TTL_MS });

    const first = await store.get();
    expect(first.providers.length).toBe(23);
    expect(first.fromCache).toBe(false);
    expect(counter.calls).toBe(8);

    const second = await store.get();
    expect(second.providers.length).toBe(23);
    expect(second.fromCache).toBe(true);
    expect(second.updatedAt).toBe(first.updatedAt);
    expect(counter.calls).toBe(8);

    now += DEFAULT_TTL_MS - 1;
    await store.get();
    expect(counter.calls).toBe(8);

    now += 2;
    const afterTtl = await store.get();
    expect(afterTtl.fromCache).toBe(false);
    expect(counter.calls).toBe(16);

    const forced = await store.get({ refresh: true });
    expect(forced.fromCache).toBe(false);
    expect(counter.calls).toBe(24);
  });

  test("returns stale cached data when a refresh fails and recovers later", async () => {
    let now = 5_000_000;
    const routes: Record<string, Route> = {
      [URLS.mnfst]: MNFST,
      [URLS.mnfstReadme]: MNFST_README,
      [URLS.openStatus]: STATUS,
      [URLS.openReadme]: README,
      [URLS.hub]: HUB,
      [URLS.hubFallback]: HUB,
      [URLS.freellm]: FREELLM,
      [URLS.freellmFallback]: FREELLM,
    };
    const { fetchImpl, counter } = makeFetch(routes);
    const store = new DatasetStore({ fetchImpl, urls: URLS, extraPath: EXTRA, now: () => now });

    const first = await store.get();
    expect(first.providers.length).toBe(23);

    routes[URLS.mnfst] = new Error("offline");
    routes[URLS.mnfstReadme] = new Error("offline");
    routes[URLS.openStatus] = new Error("offline");
    routes[URLS.openReadme] = new Error("offline");
    routes[URLS.hub] = new Error("offline");
    routes[URLS.hubFallback] = new Error("offline");
    routes[URLS.freellm] = new Error("offline");
    routes[URLS.freellmFallback] = new Error("offline");
    now += DEFAULT_TTL_MS + 1;

    const stale = await store.get();
    expect(stale.stale).toBe(true);
    expect(stale.fromCache).toBe(true);
    expect(stale.providers.length).toBe(23);
    expect(stale.fetchedAt).toBe(first.fetchedAt);
    expect(stale.warnings.some((warning) => warning.includes("Showing cached data"))).toBe(true);
    expect(counter.calls).toBe(16);

    routes[URLS.mnfst] = MNFST;
    routes[URLS.mnfstReadme] = MNFST_README;
    routes[URLS.openStatus] = STATUS;
    routes[URLS.openReadme] = README;
    routes[URLS.hub] = HUB;
    routes[URLS.hubFallback] = HUB;
    routes[URLS.freellm] = FREELLM;
    routes[URLS.freellmFallback] = FREELLM;
    const recovered = await store.get({ refresh: true });
    expect(recovered.stale).toBe(false);
    expect(recovered.fromCache).toBe(false);
    expect(recovered.providers.length).toBe(23);
    expect(recovered.warnings).toEqual([]);
    expect(counter.calls).toBe(24);
  });

  test("coalesces concurrent reads into one fetch batch", async () => {
    const routes: Record<string, Route> = {
      [URLS.mnfst]: MNFST,
      [URLS.mnfstReadme]: MNFST_README,
      [URLS.openStatus]: STATUS,
      [URLS.openReadme]: README,
      [URLS.hub]: HUB,
      [URLS.hubFallback]: HUB,
      [URLS.freellm]: FREELLM,
      [URLS.freellmFallback]: FREELLM,
    };
    const { fetchImpl, counter } = makeFetch(routes);
    const store = new DatasetStore({ fetchImpl, urls: URLS, extraPath: EXTRA });
    const [a, b, c] = await Promise.all([store.get(), store.get(), store.get()]);
    expect(a.providers.length).toBe(23);
    expect(b.providers.length).toBe(23);
    expect(c.providers.length).toBe(23);
    expect(counter.calls).toBe(8);
  });
});
