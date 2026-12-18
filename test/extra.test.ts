import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EXTRA_PROVIDERS_PATH, loadExtraProviders } from "../src/extra.ts";
import { normalizeHub, parseHubData } from "../src/sources.ts";
import { mergeProviders } from "../src/merge.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

describe("free-llm-api-hub parsing", () => {
  test("parses the dataset shape", () => {
    const parsed = parseHubData(fixture("hub-sample.json"));
    expect(parsed.generated).toBe("2026-12-11");
    expect(parsed.providers.length).toBe(10);
  });

  test("rejects a payload without providers", () => {
    expect(() => parseHubData("{}")).toThrow("no providers array");
    expect(() => parseHubData("not json")).toThrow(/not valid JSON/);
  });

  test("keeps only text LLMs with a confirmed, usable OpenAI-compatible endpoint", () => {
    const providers = normalizeHub(parseHubData(fixture("hub-sample.json")));
    expect(providers.length).toBe(8);

    // Runware is image-only and AI21 is not confirmed OpenAI-compatible.
    expect(providers.map((provider) => provider.id)).not.toContain("runware");
    expect(providers.map((provider) => provider.id)).not.toContain("ai21");

    const kilo = providers.find((provider) => provider.id === "kilo-gateway");
    expect(kilo?.baseUrl).toBe("https://ai-gateway.kilo.ai/api/v1");
    expect(kilo?.sources).toEqual(["free-llm-api-hub"]);
  });

  test("maps the tristate card flag, phone flag and category straight through", () => {
    const providers = normalizeHub(parseHubData(fixture("hub-sample.json")));
    const groq = providers.find((provider) => provider.id === "groq");
    expect(groq?.cardRequired).toBe(false);
    expect(groq?.category).toBe("ongoing");
    expect(groq?.status).toBe("Operational");
    expect(groq?.creditCard).toBe("No");

    const pollinations = providers.find((provider) => provider.id === "pollinations");
    expect(pollinations?.cardRequired).toBe(null);
    expect(pollinations?.category).toBe("trial");
    expect(pollinations?.notes).toContain("Free offer expires: 30 days");

    const modelscope = providers.find((provider) => provider.id.startsWith("modelscope"));
    expect(modelscope?.phoneRequired).toBe(true);
    expect(modelscope?.cardRequired).toBe(null);

    const aion = providers.find((provider) => provider.id === "aion-labs");
    expect(aion?.cardRequired).toBe(true);
    expect(aion?.creditCard).toBe("Yes");
  });

  test("merges onto the same providers the other sources list", () => {
    const hub = normalizeHub(parseHubData(fixture("hub-sample.json")));
    const merged = mergeProviders(hub);
    const groq = merged.find((provider) => provider.id === "groq");
    expect(groq?.models).toContain("llama-3.3-70b");
    expect(groq?.importable).toBe(true);
  });
});

describe("the curated local providers file", () => {
  test("the real data/extra-providers.json seeds xKiro, with its card question settled", () => {
    const { providers, error } = loadExtraProviders(EXTRA_PROVIDERS_PATH);
    expect(error).toBe("");
    expect(providers.map((provider) => provider.id)).toEqual(["xkiro", "plugsky", "ai-horde", "grexlabs", "vlm-run"]);
    const xkiro = providers[0];
    expect(xkiro.id).toBe("xkiro");
    expect(xkiro.name).toBe("xKiro");
    expect(xkiro.baseUrl).toBe("https://api.xkiro.com/v1");
    expect(xkiro.keysUrl).toBe("https://xkiro.com/dashboard");
    expect(xkiro.websiteUrl).toBe("https://xkiro.com/");
    expect(xkiro.sources).toEqual(["custom"]);
    expect(xkiro.requiresKey).toBe(true);
    expect(xkiro.category).toBe("ongoing");
    expect(xkiro.notes).toContain("500K free tokens/day");
    expect(xkiro.notes).toContain("Telegram verification");
    expect(xkiro.notes).toContain("$5 Telegram-verification credit promo ended Nov 22, 2026");
    // xKiro's deals page says "No card for the Free plan": the badge goes.
    expect(xkiro.cardRequired).toBe(false);
    expect(xkiro.creditCard).toBe("No");
  });

  test("Plugsky is seeded with its free plan, key page and the two free models", () => {
    const { providers } = loadExtraProviders(EXTRA_PROVIDERS_PATH);
    const plugsky = providers.find((provider) => provider.id === "plugsky");
    expect(plugsky?.name).toBe("Plugsky");
    expect(plugsky?.baseUrl).toBe("https://api.plugsky.com/v1");
    expect(plugsky?.websiteUrl).toBe("https://plugsky.com/");
    expect(plugsky?.keysUrl).toBe("https://plugsky.com/free-api-key");
    expect(plugsky?.models).toEqual(["plugsky-micro", "plugsky-lite"]);
    expect(plugsky?.requiresKey).toBe(true);
    expect(plugsky?.cardRequired).toBe(false);
    expect(plugsky?.category).toBe("ongoing");
    expect(plugsky?.notes).toContain("100 RPD / 50K TPD");
  });

  test("a cardRequired that is not a true/false value leaves the question open", () => {
    const { providers } = loadExtraProviders(
      fileURLToPath(new URL("./fixtures/extra-card-sample.json", import.meta.url)),
    );
    expect(providers.map((provider) => [provider.id, provider.cardRequired, provider.phoneRequired])).toEqual([
      ["needs-card", true, null],
      ["free-plan", false, true],
      ["says-nothing", null, null],
      ["garbage", null, null],
    ]);
  });

  test("a missing file yields no providers and no error", () => {
    const { providers, error } = loadExtraProviders(fileURLToPath(new URL("./fixtures/does-not-exist.json", import.meta.url)));
    expect(providers).toEqual([]);
    expect(error).toBe("");
  });

  test("an unparsable file yields an error and no providers", () => {
    const { providers, error } = loadExtraProviders(fileURLToPath(new URL("./fixtures/mnfst-readme-sample.md", import.meta.url)));
    expect(providers).toEqual([]);
    expect(error).toContain("not valid JSON");
  });

  test("entries without a name or base URL are skipped", () => {
    const { providers } = loadExtraProviders(fileURLToPath(new URL("./fixtures/extra-bad-sample.json", import.meta.url)));
    expect(providers.length).toBe(1);
    expect(providers[0].id).toBe("valid-entry");
    expect(providers[0].requiresKey).toBe(false);
    expect(providers[0].models).toEqual(["valid-1"]);
  });
});
