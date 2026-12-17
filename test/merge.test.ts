import { describe, expect, test } from "bun:test";
import { normalizeMnfst, normalizeOpenFreellm } from "../src/sources.ts";
import { mergeProviders } from "../src/merge.ts";
import { buildImportLink } from "../src/import-link.ts";

function mnfstProvider(overrides: Record<string, unknown> = {}) {
  return normalizeMnfst({
    lastUpdated: "2026-01-01",
    providers: [
      {
        name: "Acme AI",
        baseUrl: "https://api.acme.example/v1/",
        url: "https://acme.example/account",
        description: "Free tier for testing.",
        models: [
          { id: "acme-small", context: "64K", rateLimit: "10 RPM" },
          { id: "acme-large", context: "256K", rateLimit: "5 RPM" },
        ],
        ...overrides,
      },
    ],
  })[0];
}

function openProvider(overrides: Record<string, unknown> = {}) {
  const status = normalizeOpenFreellm(
    {
      catalog_updated_at: "2026-01-02",
      generated_at: "2026-01-02",
      providers: [
        {
          provider: "Acme AI",
          slug: "acme-ai",
          status: "Operational",
          free_models_count: 12,
          max_context: 262144,
          verified_protocols: ["OpenAI Chat Completions"],
          tagline: "Fast free models, no credit card.",
          base_url: "https://API.ACME.EXAMPLE/v1",
          api_key_url: "https://acme.example/keys",
          ...overrides,
        },
      ],
    },
    null,
  )[0];
  return status;
}

describe("deduplication and field merging", () => {
  test("merges by normalized base URL and combines complementary fields", () => {
    const merged = mergeProviders([mnfstProvider()], [openProvider()]);
    expect(merged.length).toBe(1);
    const provider = merged[0];
    expect(provider.id).toBe("acme-ai");
    expect(provider.name).toBe("Acme AI");
    expect(provider.sources).toEqual(["mnfst", "open-free-llm-api"]);
    expect(provider.baseUrl).toBe("https://api.acme.example/v1");
    expect(provider.keysUrl).toBe("https://acme.example/keys");
    expect(provider.status).toBe("Operational");
    expect(provider.models).toEqual(["acme-small", "acme-large"]);
    expect(provider.freeModelsCount).toBe(12);
    expect(provider.maxContext).toBe(262144);
    expect(provider.notes).toBe("Free tier for testing. · Fast free models, no credit card.");
    expect(provider.rateLimits).toBe("10 RPM; 5 RPM");
    expect(provider.modelDetails.find((detail) => detail.id === "acme-small")?.context).toBe("64K");
  });

  test("merges by canonical provider name when one source has no base URL", () => {
    const left = mnfstProvider({ baseUrl: "", url: "" });
    const right = openProvider();
    const merged = mergeProviders([left], [right]);
    expect(merged.length).toBe(1);
    expect(merged[0].baseUrl).toBe("https://api.acme.example/v1");
    expect(merged[0].keysUrl).toBe("https://acme.example/keys");
    expect(merged[0].sources).toEqual(["mnfst", "open-free-llm-api"]);
  });

  test("merges by unique normalized domain when names and paths differ", () => {
    const left = mnfstProvider({
      name: "Acme Cloud",
      baseUrl: "https://api.acme-cloud.example/v1",
      url: "https://acme-cloud.example/account",
    });
    const right = openProvider({
      provider: "Acme Labs",
      slug: "acme-labs",
      base_url: "https://open.acme-cloud.example/v1",
      api_key_url: "https://acme-cloud.example/keys",
    });
    const merged = mergeProviders([left], [right]);
    expect(merged.length).toBe(1);
    expect(merged[0].sources).toEqual(["mnfst", "open-free-llm-api"]);
    expect(merged[0].baseUrl).toBe("https://api.acme-cloud.example/v1");
    expect(merged[0].status).toBe("Operational");
  });

  test("does not merge unrelated providers and keeps ids unique", () => {
    const one = mnfstProvider();
    const two = mnfstProvider({
      name: "Other API",
      baseUrl: "https://api.other.example/v1",
      url: "https://other.example/keys",
    });
    const merged = mergeProviders([one, two]);
    expect(merged.length).toBe(2);
    expect(new Set(merged.map((provider) => provider.id)).size).toBe(2);
  });

  test("does not merge two providers on a shared non-unique domain", () => {
    const one = mnfstProvider({
      name: "One",
      baseUrl: "https://api.shared-host.example/one/v1",
      url: "https://shared-host.example/one",
    });
    const two = mnfstProvider({
      name: "Two",
      baseUrl: "https://api.shared-host.example/two/v1",
      url: "https://shared-host.example/two",
    });
    const merged = mergeProviders([one, two]);
    expect(merged.length).toBe(2);
  });

  test("prefers the more specific key page URL when merging", () => {
    const left = mnfstProvider({ url: "https://acme.example/explore/discover" });
    const right = openProvider({ api_key_url: "https://acme.example/settings/api-keys" });
    const merged = mergeProviders([left], [right]);
    expect(merged[0].keysUrl).toBe("https://acme.example/settings/api-keys");
  });
});

describe("keyless detection", () => {
  test("marks providers whose description says no API key is needed", () => {
    for (const description of [
      "Free anonymous tier (no API key, no signup): 2 RPM per IP per model.",
      "Free models with no credit card and no API key required.",
      "API gateway whose turbo models answer with no key and no account.",
      "Keyless endpoint for demos.",
    ]) {
      const merged = mergeProviders([mnfstProvider({ description })]);
      expect(merged[0].requiresKey).toBe(false);
    }
  });

  test("keeps requiresKey true for ordinary API-key providers", () => {
    const merged = mergeProviders([mnfstProvider({ description: "Free tier, no credit card required." })]);
    expect(merged[0].requiresKey).toBe(true);
  });
});

describe("importability and import links", () => {
  test("blocks placeholders and missing base URLs", () => {
    const placeholder = mergeProviders([
      mnfstProvider({ baseUrl: "https://api.acme.example/accounts/{account_id}/ai/run" }),
    ])[0];
    expect(placeholder.importable).toBe(false);
    expect(placeholder.importBlockedReason).toContain("placeholder");

    const missing = mergeProviders([mnfstProvider({ baseUrl: "" })])[0];
    expect(missing.importable).toBe(false);
    expect(missing.importBlockedReason).toContain("No public");
  });

  test("a provider whose protocol is not OpenAI-compatible is still offered", () => {
    const nonOpenAi = mergeProviders([
      mnfstProvider({ baseUrl: "https://api.acme.example/v1" }),
      openProvider({ verified_protocols: ["Acme REST API (not OpenAI-compatible)"] }),
    ])[0];
    expect(nonOpenAi.importable).toBe(true);
    expect(nonOpenAi.importBlockedReason).toBe("");
  });

  test("encodes name, chat base URL, models, website and keys", () => {
    const provider = mergeProviders([mnfstProvider()], [openProvider()])[0];
    expect(provider.importable).toBe(true);
    const link = new URL(buildImportLink(provider));
    expect(link.protocol).toBe("magpie:");
    expect(link.hostname).toBe("import");
    expect(link.searchParams.get("name")).toBe("Acme AI");
    expect(link.searchParams.get("id")).toBe("acme-ai");
    expect(link.searchParams.get("chat")).toBe("https://api.acme.example/v1");
    expect(link.searchParams.get("models")).toBe("acme-small,acme-large");
    expect(link.searchParams.get("website")).toBe("https://api.acme.example");
    expect(link.searchParams.get("keys")).toBe("https://acme.example/keys");
  });

  test("uses Magpie's gemini parameter for Gemini-native base URLs", () => {
    const provider = mergeProviders([
      mnfstProvider({
        name: "Gemini Test",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        url: "https://aistudio.google.com/app/apikey",
      }),
      openProvider({
        provider: "Gemini Test",
        slug: "gemini-test",
        base_url: "https://generativelanguage.googleapis.com/v1beta",
        api_key_url: "https://aistudio.google.com/app/apikey",
        verified_protocols: ["Google Gemini native generateContent", "OpenAI Chat Completions"],
      }),
    ])[0];
    const link = new URL(buildImportLink(provider));
    expect(link.searchParams.get("gemini")).toBe("https://generativelanguage.googleapis.com/v1beta");
    expect(link.searchParams.get("chat")).toBeNull();
    expect(link.searchParams.get("models")).toBe("acme-small,acme-large");
  });

  test("refuses to build a link for a non-importable provider", () => {
    const provider = mergeProviders([mnfstProvider({ baseUrl: "" })])[0];
    expect(() => buildImportLink(provider)).toThrow();
  });
});
