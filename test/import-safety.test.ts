import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  normalizeHub,
  normalizeMnfst,
  normalizeOpenFreellm,
  parseHubData,
  parseMnfstData,
  parseMnfstReadme,
  parseOpenFreellmReadme,
  parseOpenFreellmStatus,
} from "../src/sources.ts";
import { mergeProviders } from "../src/merge.ts";
import { applyFilters } from "../src/filters.ts";
import { applyInternationalRemaps } from "../src/remap.ts";
import { buildImportLink } from "../src/import-link.ts";
import {
  comparableBaseUrl,
  installedHasBaseUrls,
  matchInstalledProvider,
  nextCopyIdentity,
  normalizeInstalledProviders,
  type InstalledProvider,
} from "../src/installed.ts";
import type { Provider } from "../src/types.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

function fixtureMerged(): Provider[] {
  const mnfst = applyInternationalRemaps(
    normalizeMnfst(
      parseMnfstData(fixture("mnfst-sample.json")),
      parseMnfstReadme(fixture("mnfst-readme-sample.md")),
    ),
  );
  const open = applyInternationalRemaps(
    normalizeOpenFreellm(
      parseOpenFreellmStatus(fixture("openfreellm-status-sample.json")),
      parseOpenFreellmReadme(fixture("openfreellm-readme-sample.md")),
    ),
  );
  const hub = applyInternationalRemaps(normalizeHub(parseHubData(fixture("hub-sample.json"))));
  return mergeProviders(mnfst, open, hub);
}

function provider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: "acme",
    name: "Acme",
    baseUrl: "https://api.acme.example/v1",
    keysUrl: "https://acme.example/keys",
    docsUrl: "https://acme.example/docs",
    websiteUrl: "https://acme.example",
    models: ["acme-1"],
    requiresKey: true,
    rateLimits: "",
    notes: "",
    status: "Operational",
    sources: ["mnfst"],
    aliases: ["acme"],
    modelDetails: [{ id: "acme-1" }],
    freeModelsCount: 1,
    maxContext: null,
    protocols: ["OpenAI Chat Completions"],
    creditCard: "No",
    importable: true,
    importBlockedReason: "",
    country: "US",
    openAiBaseUrl: "",
    iconUrl: "https://www.google.com/s2/favicons?domain=acme.example&sz=128",
    cardRequired: false,
    phoneRequired: null,
    category: "ongoing",
    endsOn: "",
    ...overrides,
  };
}

describe("Get a key: keys= and keysUrl fallbacks", () => {
  test("every addable kept provider has an https keysUrl and keys= in its import link", () => {
    const { kept } = applyFilters(fixtureMerged());
    for (const item of kept) {
      if (!item.importable) continue;
      expect(item.keysUrl).toMatch(/^https:\/\//);
      const link = buildImportLink(item);
      const raw = link.split("&");
      expect(raw.some((part) => part === `keys=${encodeURIComponent(item.keysUrl)}`)).toBe(true);
      const parsed = new URL(link);
      expect(parsed.searchParams.get("keys")).toBe(item.keysUrl);
      expect(parsed.searchParams.get("key")).toBeNull();
      expect(link.length).toBeLessThan(4000);
      const models = parsed.searchParams.get("models")?.split(",") ?? [];
      expect(models.length).toBeLessThanOrEqual(200);
      expect(new Set(models).size).toBe(models.length);
    }
  });

  test("Agnes AI keeps its dedicated key page and encodes it in the import link", () => {
    const { kept } = applyFilters(fixtureMerged());
    const agnes = kept.find((item) => item.id === "agnes-ai");
    expect(agnes).toBeDefined();
    expect(agnes?.keysUrl).toBe("https://platform.agnes-ai.com/settings/apiKeys");
    const link = buildImportLink(agnes!);
    expect(link).toContain("&keys=https%3A%2F%2Fplatform.agnes-ai.com%2Fsettings%2FapiKeys");
    expect(new URL(link).searchParams.get("keys")).toBe("https://platform.agnes-ai.com/settings/apiKeys");
  });

  test("a hub entry with keys_url null falls back to docs_url", () => {
    const hub = normalizeHub(parseHubData(fixture("hub-sample.json")));
    const kilo = hub.find((item) => item.id === "kilo-gateway");
    expect(kilo?.docsUrl).toBe("https://kilo.ai/docs/gateway");
    const [merged] = mergeProviders([kilo!]);
    expect(merged.keysUrl).toBe("https://kilo.ai/docs/gateway");
    const link = new URL(buildImportLink(merged));
    expect(link.searchParams.get("keys")).toBe("https://kilo.ai/docs/gateway");
  });

  test("docsUrl is preferred over websiteUrl, and websiteUrl is the last fallback", () => {
    const withDocs = mergeProviders([
      provider({ keysUrl: "", docsUrl: "https://acme.example/signup", websiteUrl: "https://acme.example" }),
    ])[0];
    expect(withDocs.keysUrl).toBe("https://acme.example/signup");

    const withSite = mergeProviders([
      provider({ keysUrl: "", docsUrl: "", websiteUrl: "https://acme.example/" }),
    ])[0];
    expect(withSite.keysUrl).toBe("https://acme.example/");

    const none = mergeProviders([
      provider({ keysUrl: "", docsUrl: "", websiteUrl: "", baseUrl: "", openAiBaseUrl: "" }),
    ])[0];
    expect(none.keysUrl).toBe("");
  });

  test("a keyless provider still gets keys= (no key= prefilled) and an invalid keysUrl is omitted", () => {
    const keyless = mergeProviders([provider({ requiresKey: false, keysUrl: "https://acme.example/keys" })])[0];
    const parsed = new URL(buildImportLink(keyless));
    expect(parsed.searchParams.get("key")).toBeNull();
    expect(parsed.searchParams.get("keys")).toBe("https://acme.example/keys");

    const insecure = buildImportLink(provider({ keysUrl: "http://acme.example/keys" }));
    expect(new URL(insecure).searchParams.get("keys")).toBeNull();
  });

  test("a huge model list is capped at 200 models and stays deduplicated", () => {
    const many = Array.from({ length: 260 }, (_, index) => `model-${index}`);
    const link = new URL(buildImportLink(provider({ models: many, modelDetails: many.map((id) => ({ id })) })));
    const models = link.searchParams.get("models")?.split(",") ?? [];
    expect(models.length).toBe(200);
    expect(models[0]).toBe("model-0");
    expect(models[199]).toBe("model-199");
  });
});

describe("Added detection and safe copy imports", () => {
  const xkiro = provider({
    id: "xkiro",
    name: "xKiro",
    baseUrl: "https://api.xkiro.com/v1",
    keysUrl: "https://xkiro.com/dashboard",
    websiteUrl: "https://xkiro.com",
  });
  const agnes = provider({
    id: "agnes-ai",
    name: "Agnes AI",
    baseUrl: "https://apihub.agnes-ai.com/v1",
    keysUrl: "https://platform.agnes-ai.com/settings/apiKeys",
    websiteUrl: "https://apihub.agnes-ai.com",
  });

  test("normalizes base URLs to origin plus trimmed lower-case path", () => {
    expect(comparableBaseUrl("HTTPS://API.XKIRO.COM/v1/")).toBe("https://api.xkiro.com/v1");
    expect(comparableBaseUrl("https://api.xkiro.com/V1")).toBe("https://api.xkiro.com/v1");
    expect(comparableBaseUrl("https://api.xkiro.com/v1/?x=1#y")).toBe("https://api.xkiro.com/v1");
    expect(comparableBaseUrl("http://api.xkiro.com/v1")).toBe("http://api.xkiro.com/v1");
    expect(comparableBaseUrl("ftp://api.xkiro.com/v1")).toBe("");
  });

  test("matches existing providers by canonical id, including xKiro and Agnes AI variants", () => {
    expect(matchInstalledProvider(xkiro, [{ id: "xkiro", name: "xKiro", baseUrl: "" }])?.kind).toBe("id");
    expect(matchInstalledProvider(xkiro, [{ id: "xKiro", name: "xKiro", baseUrl: "" }])?.kind).toBe("id");
    expect(matchInstalledProvider(agnes, [{ id: "Agnes AI", name: "Agnes AI", baseUrl: "" }])?.kind).toBe("id");
    expect(matchInstalledProvider(agnes, [{ id: "agnes-ai", name: "Agnes AI", baseUrl: "" }])?.kind).toBe("id");
    expect(matchInstalledProvider(agnes, [{ id: "something-else", name: "Something Else", baseUrl: "" }])).toBeNull();
  });

  test("matches existing providers by normalized baseUrl even when id and name differ", () => {
    const match = matchInstalledProvider(xkiro, [
      { id: "my-kiro", name: "My Kiro", baseUrl: "HTTPS://API.XKIRO.COM/v1/" },
    ]);
    expect(match?.kind).toBe("baseUrl");
    expect(match?.item.id).toBe("my-kiro");

    const agnesMatch = matchInstalledProvider(agnes, [
      { id: "custom-name", name: "Custom Name", baseUrl: "HTTPS://APIHUB.AGNES-AI.COM/V1/" },
    ]);
    expect(agnesMatch?.kind).toBe("baseUrl");
    expect(matchInstalledProvider(agnes, [{ id: "custom", name: "Custom", baseUrl: "https://other.example/v1" }])).toBeNull();
  });

  test("reads baseUrl fields when a host exposes them and reports when it does not", () => {
    const withUrls = normalizeInstalledProviders([
      { id: "groq", name: "Groq", baseUrl: "https://api.groq.com/openai/v1", icon: "data:image/png;base64,abc" },
    ]);
    expect(withUrls).toEqual([{ id: "groq", name: "Groq", baseUrl: "https://api.groq.com/openai/v1" }]);
    expect(installedHasBaseUrls(withUrls)).toBe(true);

    const idsOnly = normalizeInstalledProviders([{ id: "groq", name: "Groq", icon: "data:image/png;base64,abc" }]);
    expect(idsOnly).toEqual([{ id: "groq", name: "Groq", baseUrl: "" }]);
    expect(installedHasBaseUrls(idsOnly)).toBe(false);
  });

  test("generates unique copy ids and names: -2, -3, ...", () => {
    const installed: InstalledProvider[] = [
      { id: "groq", name: "Groq", baseUrl: "" },
      { id: "groq-2", name: "Groq 2", baseUrl: "" },
    ];
    expect(nextCopyIdentity(provider({ id: "groq", name: "Groq" }), installed)).toEqual({
      id: "groq-3",
      name: "Groq 3",
    });
    expect(nextCopyIdentity(provider({ id: "groq", name: "Groq" }), [{ id: "groq", name: "Groq", baseUrl: "" }])).toEqual({
      id: "groq-2",
      name: "Groq 2",
    });
    // A name collision alone also moves the suffix on, keeping id and name matched.
    expect(
      nextCopyIdentity(provider({ id: "groq", name: "Groq" }), [
        { id: "other", name: "Groq 2", baseUrl: "" },
      ]),
    ).toEqual({ id: "groq-3", name: "Groq 3" });
  });

  test("copy import links use the unique id and display name", () => {
    const groq = provider({ id: "groq", name: "Groq", baseUrl: "https://api.groq.com/openai/v1" });
    const identity = nextCopyIdentity(groq, [{ id: "groq", name: "Groq", baseUrl: "" }]);
    const link = new URL(buildImportLink(groq, identity));
    expect(link.searchParams.get("id")).toBe("groq-2");
    expect(link.searchParams.get("name")).toBe("Groq 2");
    expect(link.searchParams.get("chat")).toBe("https://api.groq.com/openai/v1");
  });

  test("the UI hides direct Add for added providers, shows the note, and offers Add as copy", () => {
    const app = readFileSync(fileURLToPath(new URL("../ui/app.js", import.meta.url)), "utf8");
    expect(app).toContain("Already added — to keep your existing keys, open this provider in Magpie's Providers editor and click Add another key.");
    expect(app).toContain("Add as copy");
    expect(app).toContain("creates a separate provider entry");
    expect(app).toContain('if (isAdded(provider))');
    expect(app).toContain('mode: "copy"');
    expect(app).toContain("Added check: Magpie providers:list gives id and name only");
    // The direct import call in the copy branch is the only addToMagpie call
    // inside the added branch; the normal Add button stays in the other one.
    const addedBranch = app.slice(app.indexOf("if (isAdded(provider))"), app.indexOf('const add = el("button", "btn btn-primary", "Add to Magpie")'));
    expect(addedBranch).toContain("Add as copy");
    expect(addedBranch).not.toContain('"Add to Magpie"');
  });
});
