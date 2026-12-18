import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatasetStore } from "../src/dataset.ts";
import { EXTRA_PROVIDERS_PATH, loadExtraProviders } from "../src/extra.ts";
import { normalizeFreeLlm, normalizeHub, normalizeMnfst, normalizeOpenFreellm, parseFreeLlmData } from "../src/sources.ts";
import { isKeyless, mergeProviders } from "../src/merge.ts";
import { applyFilters, cardUnconfirmed } from "../src/filters.ts";
import { applyInternationalRemaps } from "../src/remap.ts";
import { brandDomain } from "../src/icons.ts";
import { buildImportLink } from "../src/import-link.ts";
import { normalizeName } from "../src/util.ts";
import { daysLeft, verifiedExclusion, windDownFor } from "../src/verified.ts";
import type { Provider } from "../src/types.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const FREELLM = fixture("freellm-sample.json");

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

type Route = string | Error;

/** A fetch that answers from a route table; an unlisted URL rejects. */
function makeFetch(routes: Record<string, Route>) {
  const counter = { calls: 0 };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    counter.calls += 1;
    const route = routes[url];
    if (route === undefined) throw new Error(`unexpected URL ${url}`);
    if (route instanceof Error) throw route;
    return { ok: true, status: 200, statusText: "OK", body: null, text: async () => route } as unknown as Response;
  }) as typeof fetch;
  return { fetchImpl, counter };
}

const allRoutes: Record<string, Route> = {
  [URLS.mnfst]: fixture("mnfst-sample.json"),
  [URLS.mnfstReadme]: fixture("mnfst-readme-sample.md"),
  [URLS.openStatus]: fixture("openfreellm-status-sample.json"),
  [URLS.openReadme]: fixture("openfreellm-readme-sample.md"),
  [URLS.hub]: fixture("hub-sample.json"),
  [URLS.hubFallback]: fixture("hub-sample.json"),
  [URLS.freellm]: FREELLM,
  [URLS.freellmFallback]: FREELLM,
};

/** The whole pipeline over the fixtures, with the real curated file. */
async function fixtureSnapshot(routes: Record<string, Route> = allRoutes) {
  const { fetchImpl } = makeFetch(routes);
  const store = new DatasetStore({ fetchImpl, urls: URLS, extraPath: EXTRA_PROVIDERS_PATH });
  return store.get();
}

function provider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: "acme",
    name: "Acme",
    baseUrl: "https://api.acme.example/v1",
    keysUrl: "https://acme.example/keys",
    docsUrl: "",
    websiteUrl: "https://acme.example",
    models: ["acme-1"],
    requiresKey: true,
    rateLimits: "",
    notes: "A free tier.",
    status: "",
    sources: ["mnfst"],
    aliases: ["acme"],
    modelDetails: [{ id: "acme-1" }],
    freeModelsCount: 1,
    maxContext: null,
    protocols: [],
    creditCard: "No",
    importable: true,
    importBlockedReason: "",
    country: "US",
    openAiBaseUrl: "",
    iconUrl: "",
    cardRequired: false,
    phoneRequired: null,
    category: "ongoing",
    endsOn: "",
    ...overrides,
  };
}

const DAY_BEFORE_END = Date.UTC(2026, 11, 27, 12);
const LAST_DAY = Date.UTC(2026, 11, 28, 23, 59, 59);
const DAY_AFTER_END = Date.UTC(2026, 12, 29, 0, 0, 0);

// ---------------------------------------------------------------------------
// Dead free tiers
// ---------------------------------------------------------------------------

describe("dead free tiers are left out, each with its reason", () => {
  const DEAD: Array<[name: string, host: string, reasonHas: string, evidenceHas: string]> = [
    ["Mistral AI", "api.mistral.ai", "HTTP 402 with code 2314", "docs.mistral.ai/resources/error-glossary"],
    ["Ollama Cloud", "ollama.com", "Pay as you go", "ollama.com/pricing"],
    ["Chutes.ai", "llm.chutes.ai", "prepaid", "chutes.ai/pricing"],
    ["Glhf.chat", "glhf.chat", "526", "synthetic.new/pricing"],
    ["Grok (xAI)", "api.x.ai", "No free API tier is documented", "docs.grok.com"],
    ["LLM7.io", "api.llm7.io", "88 models", "api.llm7.io/v1/models"],
  ];

  test("the six the community lists still call free are retired from the fixture dataset", async () => {
    const snapshot = await fixtureSnapshot();
    const kept = snapshot.providers.map((item) => item.name);
    expect([...snapshot.filtered.retired].sort()).toEqual(DEAD.map(([name]) => name).sort());
    for (const [name, , reasonHas, evidenceHas] of DEAD) {
      expect(kept).not.toContain(name);
      const excluded = snapshot.excluded.find((item) => item.name === name);
      expect(excluded?.rule).toBe("retired");
      expect(excluded?.reason).toContain(reasonHas);
      expect(excluded?.evidence).toContain(evidenceHas);
      expect(excluded?.checked).toBe("2026-12-18");
    }
  });

  test("the merge still sees them (the lists are merged whole); only the filters drop them", () => {
    const merged = mergeProviders([
      provider({ id: "mistral-ai", name: "Mistral AI", baseUrl: "https://api.mistral.ai/v1" }),
    ]);
    expect(merged).toHaveLength(1);
    expect(applyFilters(merged).kept).toHaveLength(0);
  });

  test("three more paid-only endpoints are retired before any list rediscovers them", () => {
    for (const [host, reasonHas] of [
      ["api.arliai.com", "$15"],
      ["api.iteracompute.com", "invite-a-friend"],
      ["inference.hetzner.com", "We bill by consumption"],
      ["api.grok.com", "No free API tier"],
    ] as const) {
      const fact = verifiedExclusion(provider({ baseUrl: `https://${host}/v1` }));
      expect(fact?.kind).toBe("retired");
      expect(fact?.reason).toContain(reasonHas);
      expect(fact?.evidence).toMatch(/^https:\/\//);
    }
  });

  test("an exclusion follows the endpoint host, never a vendor's name", () => {
    // A listing that routes Mistral's models through another gateway, or a
    // provider that merely shares a name, is not the retired endpoint.
    expect(verifiedExclusion(provider({ name: "Mistral models via a gateway" }))).toBeNull();
    expect(verifiedExclusion(provider({ id: "mistral-ai", name: "Mistral AI" }))).toBeNull();
    expect(verifiedExclusion(provider({ baseUrl: "https://api.mistral.ai.example/v1" }))).toBeNull();
    expect(verifiedExclusion(provider({ baseUrl: "" }))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A free tier with an announced end date
// ---------------------------------------------------------------------------

describe("a free tier that is winding down warns first and retires on its date", () => {
  const mercury = (overrides: Partial<Provider> = {}) =>
    mergeProviders([
      provider({
        id: "inception-mercury",
        name: "Inception (Mercury)",
        baseUrl: "https://api.inceptionlabs.ai/v1",
        notes: "One-time 100 million free tokens for every new account.",
        category: "trial",
        ...overrides,
      }),
    ])[0];

  test("the warning leads the notes, states the date, and is written once", () => {
    const item = mercury();
    expect(item.endsOn).toBe("2026-12-28");
    expect(item.notes.startsWith("Mercury API wind-down: fully available through December 28, 2026;")).toBe(true);
    expect(item.notes).toContain("API requests stop being served");
    // The source's own notes follow it, untouched.
    expect(item.notes).toContain("One-time 100 million free tokens");
    // Finalizing an already finalized provider does not repeat the warning.
    const again = mergeProviders([item])[0];
    expect(again.notes).toBe(item.notes);
    expect(windDownFor("https://api.inceptionlabs.ai/v1")?.evidence).toBe(
      "https://docs.inceptionlabs.ai/support/wind-down",
    );
  });

  test("it stays on the list until the last day, then leaves by itself", () => {
    const item = mercury();
    const before = applyFilters([item], DAY_BEFORE_END);
    expect(before.kept).toHaveLength(1);
    expect(before.kept[0].endsOn).toBe("2026-12-28");
    expect(before.retired).toHaveLength(0);
    expect(applyFilters([item], LAST_DAY).kept).toHaveLength(1);

    const after = applyFilters([item], DAY_AFTER_END);
    expect(after.kept).toHaveLength(0);
    expect(after.retired.map((entry) => entry.name)).toEqual(["Inception (Mercury)"]);
    expect(after.excluded[0]).toMatchObject({ rule: "retired" });
    expect(after.excluded[0].reason).toContain("The free offer ended on 2026-12-28");
    expect(after.excluded[0].evidence).toContain("docs.inceptionlabs.ai/support/wind-down");
  });

  test("counts the days that are left, in whole days", () => {
    expect(daysLeft("2026-12-28", Date.UTC(2026, 11, 18, 23))).toBe(10);
    expect(daysLeft("2026-12-28", Date.UTC(2026, 11, 28, 1))).toBe(0);
    expect(daysLeft("2026-12-28", Date.UTC(2026, 11, 29))).toBe(0);
    expect(daysLeft("", DAY_AFTER_END)).toBe(0);
  });

  test("the page shows the warning on its own line, above the folded notes", () => {
    const app = readFileSync(fileURLToPath(new URL("../ui/app.js", import.meta.url)), "utf8");
    expect(app).toContain('el("div", "ending-note")');
    expect(app).toContain("This free tier ends ");
    expect(app).toContain("days left");
    expect(app).toContain('"badge badge-expiring"');
    // Both the provider card and the models view row call it.
    expect(app.match(/= renderEndingNotice\(provider\)/g)?.length).toBe(2);
    const card = app.slice(app.indexOf("function renderCard("), app.indexOf("function renderModelProviderRow("));
    expect(card.indexOf("renderEndingNotice(provider)")).toBeLessThan(card.indexOf('el("p", "notes"'));
    const css = readFileSync(fileURLToPath(new URL("../ui/style.css", import.meta.url)), "utf8");
    expect(css).toContain(".ending-note");
    expect(css).toContain(".badge-expiring");
  });
});

// ---------------------------------------------------------------------------
// Listings that need a mainland-Chinese phone number or identity
// ---------------------------------------------------------------------------

describe("listings that need a mainland phone number or identity are left out", () => {
  test("Moark: the sign-in only accepts a mainland Chinese mobile number", () => {
    const moark = provider({
      id: "moark-gitee-ai",
      name: "Moark (Gitee AI)",
      baseUrl: "https://api.moark.com/v1",
      notes: "100 free API calls per account per day. Operated in China (ICP-registered).",
    });
    // Its endpoint is a .com one, so the domain rule alone would keep it.
    const fact = verifiedExclusion(moark);
    expect(fact?.kind).toBe("china");
    expect(fact?.reason).toContain("mainland Chinese mobile number");
    expect(fact?.reason).toContain("1[3-9]");
    expect(fact?.reason).toContain("粤ICP备2025437811号");
    expect(fact?.evidence).toContain("moark.com/login");
    const outcome = applyFilters([moark]);
    expect(outcome.kept).toHaveLength(0);
    expect(outcome.chinaOnly.map((item) => item.name)).toEqual(["Moark (Gitee AI)"]);
    expect(outcome.excluded[0].rule).toBe("chinaOnly");
  });

  test("Volcengine Ark and iFlytek's mainland platform require real-name authentication", () => {
    for (const [host, evidence] of [
      ["ark.cn-beijing.volces.com", "docs.volcengine.com/docs/ark/platform-capabilities-overview"],
      ["spark-api-open.xf-yun.com", "xfyun.cn"],
      ["api.baichuan-ai.com", "baichuan-ai.com"],
    ] as const) {
      const fact = verifiedExclusion(provider({ baseUrl: `https://${host}/v1` }));
      expect(fact?.kind).toBe("china");
      expect(fact?.evidence).toContain(evidence);
    }
  });

  test("Cerebras (card) and AMD Radeon Cloud (.cn) stay out of the Free-LLM rows", async () => {
    const snapshot = await fixtureSnapshot();
    const kept = snapshot.providers.map((item) => item.name);
    expect(kept).not.toContain("Cerebras");
    expect(snapshot.filtered.cardRequired).toContain("Cerebras");
    expect(snapshot.excluded.find((item) => item.name === "Cerebras")?.reason).toContain("payment card");
    expect(kept).not.toContain("AMD Radeon Cloud (Token Factory)");
    expect(snapshot.filtered.chinaOnly).toContain("AMD Radeon Cloud (Token Factory)");
    expect(snapshot.excluded.find((item) => item.name === "AMD Radeon Cloud (Token Factory)")?.reason).toContain(
      "mainland-China domain",
    );
    // The Volcengine row the catalog carries is the mainland platform.
    const volcengine = snapshot.excluded.find((item) => item.name === "Volcengine Ark (ByteDance Doubao)");
    expect(volcengine?.rule).toBe("chinaOnly");
    expect(volcengine?.reason).toContain("实名认证");
  });
});

// ---------------------------------------------------------------------------
// Listings whose endpoint cannot be used
// ---------------------------------------------------------------------------

describe("listings whose endpoint has no chat route are left out", () => {
  test("Friendli, NLP Cloud and Inola's /v1/infer base", () => {
    for (const [baseUrl, reasonHas] of [
      ["https://inference.friendli.ai/v1", "404"],
      ["https://api.nlpcloud.io/v1", "404"],
      ["https://api.inola.ai/v1/infer", "not a chat LLM"],
    ] as const) {
      const outcome = applyFilters([provider({ baseUrl })]);
      expect(outcome.kept).toHaveLength(0);
      expect(outcome.unusable).toHaveLength(1);
      expect(outcome.excluded[0].reason).toContain(reasonHas);
    }
    // The fact is about that path: the host's plain /v1 base is not touched.
    expect(verifiedExclusion(provider({ baseUrl: "https://api.inola.ai/v1" }))).toBeNull();
  });

  test("the Free-LLM sample's Friendli row is dropped with that reason", async () => {
    const snapshot = await fixtureSnapshot();
    expect(snapshot.providers.map((item) => item.name)).not.toContain("Friendli AI");
    expect(snapshot.filtered.unusable).toContain("Friendli AI");
    expect(snapshot.excluded.find((item) => item.id === "friendli-ai")?.evidence).toContain("inference.friendli.ai");
  });
});

// ---------------------------------------------------------------------------
// xKiro and Plugsky in the curated file
// ---------------------------------------------------------------------------

describe("xKiro and Plugsky", () => {
  test("xKiro's Card? badge is gone: its deals page says no card for the Free plan", async () => {
    const snapshot = await fixtureSnapshot();
    const xkiro = snapshot.providers.find((item) => item.id === "xkiro");
    expect(xkiro).toBeDefined();
    expect(xkiro?.cardRequired).toBe(false);
    expect(cardUnconfirmed(xkiro!)).toBe(false);
    expect(xkiro?.requiresKey).toBe(true);
    // The ended $5 credit promo is noted and does not read as a card requirement.
    expect(xkiro?.notes).toContain("no card for the Free plan");
    expect(xkiro?.notes).toContain("$5 Telegram-verification credit promo ended Nov 22, 2026");
    expect(new URL(buildImportLink(xkiro!)).searchParams.get("keys")).toBe("https://xkiro.com/dashboard");
  });

  test("Plugsky loads, and Free-LLM's own Plugsky row folds into the curated entry", async () => {
    const snapshot = await fixtureSnapshot();
    const plugsky = snapshot.providers.filter((item) => item.baseUrl === "https://api.plugsky.com/v1");
    expect(plugsky).toHaveLength(1);
    expect(plugsky[0].id).toBe("plugsky");
    expect(plugsky[0].name).toBe("Plugsky");
    expect(plugsky[0].sources).toEqual(["custom", "free-llm"]);
    expect(plugsky[0].cardRequired).toBe(false);
    expect(plugsky[0].category).toBe("ongoing");
    // The curated notes win over the catalog's shorter line.
    expect(plugsky[0].notes).toContain("Free $0 plan, no card, 6-digit email verification");
    expect(plugsky[0].notes).toContain("Older accounts keep 500 RPD / 250K TPD until migration");
    expect(plugsky[0].keysUrl).toBe("https://plugsky.com/free-api-key");
    expect(plugsky[0].models).toEqual(["plugsky-micro", "plugsky-lite"]);
    const link = new URL(buildImportLink(plugsky[0]));
    expect(link.searchParams.get("chat")).toBe("https://api.plugsky.com/v1");
    expect(link.searchParams.get("models")).toBe("plugsky-micro,plugsky-lite");
    expect(link.searchParams.get("keys")).toBe("https://plugsky.com/free-api-key");
  });
});

// ---------------------------------------------------------------------------
// The fourth live source
// ---------------------------------------------------------------------------

describe("nejib1/Free-LLM catalog", () => {
  test("parses the catalog's own fields and rejects anything else", () => {
    const parsed = parseFreeLlmData(FREELLM);
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.updatedAt).toBe("2026-12-18T02:10:23+01:00");
    expect(parsed.generated).toBe("2026-12-18T12:54:00+01:00");
    expect(parsed.providers).toHaveLength(21);
    expect(() => parseFreeLlmData("{}")).toThrow("no providers array");
    expect(() => parseFreeLlmData("not json")).toThrow("Free-LLM catalog.json is not valid JSON");
    expect(() => parseFreeLlmData([])).toThrow("no providers array");
  });

  test("loads only the rows it has verified, that are hosted, OpenAI-compatible, and chat", () => {
    const providers = normalizeFreeLlm(parseFreeLlmData(FREELLM));
    const ids = providers.map((item) => item.id);
    expect(providers).toHaveLength(14);
    // Not verified against an official page: a claim, not a confirmed tier.
    for (const slug of ["jina-ai", "kiosapi", "moark", "nous-portal", "z-ai"]) {
      expect(ids).not.toContain(slug);
    }
    // Software the reader hosts themselves.
    expect(ids).not.toContain("ollama");
    // Embeddings and rerankers only: no chat model to offer.
    expect(ids).not.toContain("voyage-ai");
    expect(ids).toContain("grexlabs");
    expect(providers.every((item) => item.sources === undefined || item.sources.join() === "free-llm")).toBe(true);
    expect(providers.every((item) => item.baseUrl.startsWith("https://"))).toBe(true);
    expect(providers.every((item) => item.endsOn === "")).toBe(true);
  });

  test("maps the sign-up requirement to the card and phone flags", () => {
    const providers = normalizeFreeLlm(parseFreeLlmData(FREELLM));
    const bySlug = (slug: string) => providers.find((item) => item.aliases.includes(normalizeName(slug)));
    // A card is a card.
    expect(bySlug("cerebras")?.cardRequired).toBe(true);
    expect(bySlug("cerebras")?.creditCard).toBe("Yes");
    // A plain registration, or no sign-up at all, says no card is wanted.
    expect(bySlug("aethercomputee")?.cardRequired).toBe(false);
    expect(bySlug("grexlabs")?.cardRequired).toBe(false);
    // Phone verification alone leaves the card question open, and is flagged.
    expect(bySlug("hyperbolic")?.cardRequired).toBe(null);
    expect(bySlug("hyperbolic")?.phoneRequired).toBe(true);
    expect(bySlug("aethercomputee")?.phoneRequired).toBe(null);
  });

  test("marks one-time credits as trials and says what they are", () => {
    const providers = normalizeFreeLlm(parseFreeLlmData(FREELLM));
    const bySlug = (slug: string) => providers.find((item) => item.aliases.includes(normalizeName(slug)));
    expect(bySlug("amd-token-lab")?.category).toBe("trial");
    expect(bySlug("hyperbolic")?.category).toBe("trial");
    expect(bySlug("hyperbolic")?.notes).toBe("Trial credit: $1 after phone verification (Free Tier).");
    expect(bySlug("aethercomputee")?.category).toBe("ongoing");
    expect(bySlug("aethercomputee")?.notes).toBe("");
  });

  test("takes a model's id, falling back to its key where the id is empty, and only chat models", () => {
    const providers = normalizeFreeLlm(parseFreeLlmData(FREELLM));
    const bySlug = (slug: string) => providers.find((item) => item.aliases.includes(normalizeName(slug)));
    expect(bySlug("aethercomputee")?.models).toHaveLength(4);
    expect(bySlug("aethercomputee")?.models.slice(1)).toEqual(["glm-5.3-flash", "mimo-2.6-flash", "gpt-6-luna"]);
    // AMD Token Lab's rows carry the request id in `key` and no id at all.
    expect(bySlug("amd-token-lab")?.models).toHaveLength(4);
    expect(bySlug("amd-token-lab")?.models[0]).toBe("gemma-4-31b");
    expect(bySlug("amd-token-lab")?.models).toEqual(expect.arrayContaining(["deepseek-v4-flash", "qwen3.8-27b"]));
    expect(bySlug("plugsky")?.models).toEqual(["plugsky-micro", "plugsky-lite"]);
  });

  test("keeps its limits, drops the 'See provider' placeholders, and leaves the key page to the provider", () => {
    const providers = normalizeFreeLlm(parseFreeLlmData(FREELLM));
    const aihubmix = providers.find((item) => item.aliases.includes(normalizeName("aihubmix")));
    expect(aihubmix?.rateLimits).toBe(
      "5 RPM per account on most *-free routes; 100 requests/day and 1M tokens/day per account " +
        "(500 RPD on some, e.g. glm-4.7-flash-free, coding-minimax-m3-free)",
    );
    expect(aihubmix?.keysUrl).toBe("");
    expect(aihubmix?.docsUrl).toBe("");
    expect(aihubmix?.websiteUrl).toBe("https://aihubmix.com/");
    // baichuan (not in this sample) writes "See provider" everywhere; the
    // placeholder is dropped wherever it appears.
    const sample = normalizeFreeLlm(
      parseFreeLlmData(
        JSON.stringify({
          schema_version: 2,
          providers: [
            {
              slug: "x",
              name: "X",
              type: "API",
              verified: true,
              openai_compatible: true,
              openai_base_url: "https://api.x.example/v1",
              website: "https://x.example",
              rate_limit: "See provider",
              daily_limit: "See provider",
              models: [{ id: "m", kind: "chat" }],
            },
          ],
        }),
      ),
    );
    expect(sample[0].rateLimits).toBe("");
    expect(sample[0].category).toBe("ongoing");
  });

  test("falls back to its CDN copy when the live catalog fails, and degrades when both do", async () => {
    const viaFallback = await fixtureSnapshot({ ...allRoutes, [URLS.freellm]: new Error("503") });
    expect(viaFallback.sources.freellm.ok).toBe(true);
    expect(viaFallback.sources.freellm.count).toBe(14);
    expect(viaFallback.warnings).toEqual([]);
    expect(viaFallback.providers.some((item) => item.id === "aethercomputee")).toBe(true);

    // A primary that does not parse counts as failed too.
    const unparsable = await fixtureSnapshot({ ...allRoutes, [URLS.freellm]: "<html>blocked</html>" });
    expect(unparsable.sources.freellm.ok).toBe(true);
    expect(unparsable.warnings).toEqual([]);

    const down = await fixtureSnapshot({
      ...allRoutes,
      [URLS.freellm]: new Error("offline"),
      [URLS.freellmFallback]: new Error("offline"),
    });
    expect(down.sources.freellm.ok).toBe(false);
    expect(down.sources.freellm.error).toBe("offline");
    expect(down.warnings.some((warning) => warning.startsWith("Free-LLM could not be loaded"))).toBe(true);
    // The other three lists still load.
    expect(down.sources.mnfst.ok).toBe(true);
    expect(down.sources.openfreellm.ok).toBe(true);
    expect(down.sources.hub.ok).toBe(true);
    expect(down.providers.some((item) => item.id === "groq")).toBe(true);
    expect(down.providers.some((item) => item.id === "aethercomputee")).toBe(false);
  });

  test("a card another list already covers keeps its own phone flag", async () => {
    const snapshot = await fixtureSnapshot();
    // Free-LLM marks NVIDIA NIM as phone_verification; the lists that
    // already cover it say nothing, so the card says nothing either.
    const nvidia = snapshot.providers.find((item) => item.id === "nvidia-nim");
    expect(nvidia?.sources).toContain("free-llm");
    expect(nvidia?.phoneRequired).toBe(null);
    // The bigmodel.cn row (phone_verification) is remapped onto Z.ai's
    // international platform, which it shares with three other lists.
    const zai = snapshot.providers.find((item) => item.id === "z-ai-zhipu-ai");
    expect(zai?.baseUrl).toBe("https://api.z.ai/api/paas/v4");
    expect(zai?.phoneRequired).toBe(null);
    expect(zai?.keysUrl).toBe("https://z.ai/manage-apikey/apikey-list");
    // A provider Free-LLM introduces carries its flag.
    expect(snapshot.providers.find((item) => item.id === "hyperbolic")?.phoneRequired).toBe(true);
  });

  test("what it adds to a covered provider is additive: the tag and the models", async () => {
    const snapshot = await fixtureSnapshot();
    const groq = snapshot.providers.find((item) => item.id === "groq");
    expect(groq?.sources).toEqual(["mnfst", "open-free-llm-api", "free-llm-api-hub", "free-llm"]);
    expect(groq?.baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(groq?.keysUrl).toBe("https://console.groq.com/keys");
    expect(groq?.models).toContain("openai/gpt-oss-120b");
    // Kilo Gateway's card had no model ids before; Free-LLM brings them.
    const kilo = snapshot.providers.find((item) => item.id === "kilo-gateway");
    expect(kilo?.models.length).toBeGreaterThan(0);
  });

  test("GrexLabs is keyless: its :free models answer a call with no credential", async () => {
    const snapshot = await fixtureSnapshot();
    const grex = snapshot.providers.find((item) => item.id === "grexlabs");
    expect(grex?.sources).toEqual(["custom", "free-llm"]);
    expect(grex?.requiresKey).toBe(false);
    expect(grex?.models.length).toBe(4);
    expect(grex?.models.every((model) => model.endsWith(":free"))).toBe(true);
    expect(isKeyless(provider({ baseUrl: "https://www.grexlabs.in/api/v1" }))).toBe(true);
    const link = new URL(buildImportLink(grex!));
    expect(link.searchParams.get("key")).toBeNull();
    expect(link.searchParams.get("keys")).toBe("https://www.grexlabs.in/dashboard");
  });

  test("the source is tagged in both views and named in the footer", () => {
    const app = readFileSync(fileURLToPath(new URL("../ui/app.js", import.meta.url)), "utf8");
    expect(app).toContain('"free-llm": "free-llm"');
    expect(app).toContain('"free-llm": "nejib1/Free-LLM (free-llm.com catalog)"');
    // One helper draws the tags, and the models view row calls it too.
    const row = app.slice(app.indexOf("function renderModelProviderRow("), app.indexOf("function renderModelCard("));
    expect(row).toContain("renderSourceTags(provider)");
    const html = readFileSync(fileURLToPath(new URL("../ui/app.html", import.meta.url)), "utf8");
    expect(html).toContain('<span class="source-name">Free-LLM</span>');
  });

  test("icon overrides point at the brand behind the API host", () => {
    expect(brandDomain(provider({ websiteUrl: "", keysUrl: "https://developer.amd.com/member-perks/" }))).toBe("amd.com");
    expect(brandDomain(provider({ websiteUrl: "https://inference.dahl.global/" }))).toBe("dahl.global");
    expect(brandDomain(provider({ websiteUrl: "https://zro.moonmath.ai/" }))).toBe("moonmath.ai");
    expect(brandDomain(provider({ websiteUrl: "https://ai-gateway.kilo.ai/docs" }))).toBe("kilo.ai");
  });
});

// ---------------------------------------------------------------------------
// Get a key: every addable provider can still be sent to a key page
// ---------------------------------------------------------------------------

describe("keys= coverage", () => {
  test("every addable provider in the fixture dataset has an https key page and keys= in its link", async () => {
    const snapshot = await fixtureSnapshot();
    const addable = snapshot.providers.filter((item) => item.importable);
    expect(addable.length).toBeGreaterThan(20);
    const missing: string[] = [];
    for (const item of addable) {
      const hasKeysPage = /^https:\/\//.test(item.keysUrl);
      const link = buildImportLink(item);
      const keys = new URL(link).searchParams.get("keys");
      if (!hasKeysPage || keys !== item.keysUrl) missing.push(item.id);
    }
    expect(missing).toEqual([]);
    // Providers Free-LLM introduced fall back to the provider's own website
    // (the catalog's key page is its own site, which is not used).
    const expectedKeyPages: Record<string, string> = {
      aethercomputee: "https://aethercomputee.com/",
      "aihubmix-free-models": "https://aihubmix.com/",
      hyperbolic: "https://app.hyperbolic.xyz/",
    };
    for (const [id, keysUrl] of Object.entries(expectedKeyPages)) {
      expect(snapshot.providers.find((entry) => entry.id === id)?.keysUrl).toBe(keysUrl);
    }
  });

  test("every provider on the page gets an https icon URL", async () => {
    const snapshot = await fixtureSnapshot();
    for (const item of snapshot.providers) {
      expect(item.iconUrl).toMatch(/^https:\/\/www\.google\.com\/s2\/favicons\?domain=.+&sz=128$/);
    }
    expect(snapshot.providers.find((item) => item.id === "amd-token-lab")?.iconUrl).toContain("domain=amd.com");
  });
});
