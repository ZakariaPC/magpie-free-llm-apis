import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  fetchText,
  normalizeMnfst,
  parseMnfstReadme,
  normalizeOpenFreellm,
  parseMnfstData,
  parseOpenFreellmReadme,
  parseOpenFreellmStatus,
} from "../src/sources.ts";
import { mergeProviders } from "../src/merge.ts";
import { buildImportLink } from "../src/import-link.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

function realMerged() {
  const mnfst = normalizeMnfst(
    parseMnfstData(fixture("mnfst-sample.json")),
    parseMnfstReadme(fixture("mnfst-readme-sample.md")),
  );
  const status = parseOpenFreellmStatus(fixture("openfreellm-status-sample.json"));
  const readme = parseOpenFreellmReadme(fixture("openfreellm-readme-sample.md"));
  const open = normalizeOpenFreellm(status, readme);
  return { mnfst, open, merged: mergeProviders(mnfst, open) };
}

describe("mnfst sample parsing", () => {
  test("parses the real data.json structure", () => {
    const parsed = parseMnfstData(fixture("mnfst-sample.json"));
    expect(parsed.lastUpdated).toBe("2026-11-15");
    expect(parsed.providers.length).toBe(18);
  });

  test("normalizes providers, models, base URLs and key pages", () => {
    const parsed = parseMnfstData(fixture("mnfst-sample.json"));
    const providers = normalizeMnfst(parsed);
    expect(providers.length).toBe(18);

    const groq = providers.find((provider) => provider.name === "Groq");
    expect(groq).toBeDefined();
    expect(groq?.baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(groq?.keysUrl).toBe("https://console.groq.com/keys");
    expect(groq?.models).toContain("openai/gpt-oss-120b");
    expect(groq?.sources).toEqual(["mnfst"]);
    expect(groq?.requiresKey).toBe(true);
    expect(groq?.status).toBe("");
    expect(groq?.notes).toContain("Free tier");

    const nvidia = providers.find((provider) => provider.name === "NVIDIA NIM");
    expect(nvidia?.models).not.toContain("+ 92 more models");
    expect(nvidia?.models).toContain("nvidia/nemotron-3-ultra-550b-a55b");
    expect(nvidia?.rateLimits).toBe("");
  });

  test("keeps placeholders readable and filters non-model rows", () => {
    const providers = normalizeMnfst(parseMnfstData(fixture("mnfst-sample.json")));
    const cloudflare = providers.find((provider) => provider.name === "Cloudflare Workers AI");
    expect(cloudflare?.baseUrl).toBe("https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run");
    expect(cloudflare?.models.every((model) => typeof model === "string" && model.length > 0)).toBe(true);
    expect(cloudflare?.models.some((model) => model.startsWith("+"))).toBe(false);
    expect(cloudflare?.models).toContain("@cf/openai/gpt-oss-120b");
  });
});

describe("open-free-llm-api sample parsing", () => {
  test("parses status.json and the README tables", () => {
    const status = parseOpenFreellmStatus(fixture("openfreellm-status-sample.json"));
    expect(status.catalog_updated_at).toBe("2026-12-17");
    expect(status.providers.length).toBe(23);

    const readme = parseOpenFreellmReadme(fixture("openfreellm-readme-sample.md"));
    expect(Object.keys(readme.quickRef).length).toBe(23);
    expect(Object.keys(readme.bestModels).length).toBe(23);
    expect(Object.keys(readme.directory).length).toBe(23);

    const nvidia = readme.bestModels["nvidia nim"];
    expect(nvidia?.models).toContain("moonshotai/kimi-k3.1-pro");
    expect(nvidia?.models.length).toBe(3);
    expect(readme.quickRef["nvidia nim"]?.keysUrl).toBe("https://build.nvidia.com/settings/api-keys");
    expect(readme.quickRef["groq"]?.creditCard).toBe("No");
  });

  test("normalizes providers with live status, models and key pages", () => {
    const status = parseOpenFreellmStatus(fixture("openfreellm-status-sample.json"));
    const readme = parseOpenFreellmReadme(fixture("openfreellm-readme-sample.md"));
    const providers = normalizeOpenFreellm(status, readme);
    expect(providers.length).toBe(23);

    const mistral = providers.find((provider) => provider.name === "Mistral AI");
    expect(mistral?.baseUrl).toBe("https://api.mistral.ai/v1");
    expect(mistral?.keysUrl).toBe("https://console.mistral.ai/api-keys");
    expect(mistral?.models).toContain("codestral");
    expect(mistral?.status).toBe("Operational");
    expect(mistral?.sources).toEqual(["open-free-llm-api"]);
    expect(mistral?.freeModelsCount).toBe(10);

    const nvidia = providers.find((provider) => provider.name === "NVIDIA NIM");
    expect(nvidia?.models).toEqual([
      "moonshotai/kimi-k3.1-pro",
      "poolside/laguna-xs-2.1",
      "z-ai/glm-5.3-flash",
    ]);
    expect(nvidia?.maxContext).toBe(1048576);
    expect(nvidia?.status).toBe("Operational");
  });

  test("can build providers from README alone when status.json is unavailable", () => {
    const readme = parseOpenFreellmReadme(fixture("openfreellm-readme-sample.md"));
    const providers = normalizeOpenFreellm(null, readme);
    expect(providers.length).toBe(23);
    const groq = providers.find((provider) => provider.name === "Groq");
    expect(groq?.baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(groq?.keysUrl).toBe("https://console.groq.com/keys");
    expect(groq?.models).toContain("openai/gpt-oss-120b");
    expect(groq?.status).toBe("");
  });
});

describe("merged real dataset", () => {
  test("deduplicates overlapping providers and keeps unique ids and base URLs", () => {
    const { mnfst, open, merged } = realMerged();
    expect(mnfst.length).toBe(18);
    expect(open.length).toBe(23);
    expect(merged.length).toBe(27);

    const ids = merged.map((provider) => provider.id);
    expect(new Set(ids).size).toBe(merged.length);

    const baseUrls = merged.map((provider) => provider.baseUrl).filter(Boolean);
    expect(new Set(baseUrls).size).toBe(baseUrls.length);

    const bothSources = merged.filter((provider) => provider.sources.length === 2);
    expect(bothSources.length).toBe(14);
    expect(bothSources.every((provider) => provider.status === "Operational")).toBe(true);
  });

  test("merges complementary fields for overlapping providers", () => {
    const { merged } = realMerged();
    const nvidia = merged.find((provider) => provider.id === "nvidia-nim");
    expect(nvidia).toBeDefined();
    expect(nvidia?.sources).toEqual(["mnfst", "open-free-llm-api"]);
    expect(nvidia?.baseUrl).toBe("https://integrate.api.nvidia.com/v1");
    // open-free-llm-api points at the direct API key settings page.
    expect(nvidia?.keysUrl).toBe("https://build.nvidia.com/settings/api-keys");
    expect(nvidia?.status).toBe("Operational");
    expect(nvidia?.freeModelsCount).toBe(85);
    expect(nvidia?.maxContext).toBe(1048576);
    expect(nvidia?.models).toContain("nvidia/nemotron-3-ultra-550b-a55b");
    expect(nvidia?.models).toContain("moonshotai/kimi-k3.1-pro");
    expect(nvidia?.models.length).toBe(4);
    expect(nvidia?.rateLimits).toContain("Up to 40 RPM");
    expect(nvidia?.notes).toContain("NVIDIA Developer Program");
    expect(nvidia?.notes).toContain("no credit card");

    const gemini = merged.find((provider) => provider.id === "google-gemini");
    expect(gemini?.sources).toEqual(["mnfst", "open-free-llm-api"]);
    expect(gemini?.models).toContain("gemini-3.8-flash");
    expect(gemini?.models).toContain("gemini-4-hydrogen");
    expect(gemini?.protocols).toContain("Google Gemini native generateContent");
    expect(gemini?.importable).toBe(true);
  });

  test("prefers the OpenAI-compatible endpoint the source lists", () => {
    const { merged } = realMerged();
    // mnfst's README lists the compatible endpoint beside the native one.
    const cohere = merged.find((provider) => provider.id === "cohere");
    expect(cohere?.baseUrl).toBe("https://api.cohere.ai/compatibility/v1");
    expect(cohere?.importable).toBe(true);

    const gemini = merged.find((provider) => provider.id === "google-gemini");
    expect(gemini?.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai");

    const cloudflare = merged.find((provider) => provider.id === "cloudflare-workers-ai");
    expect(cloudflare?.openAiBaseUrl).toBe(
      "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    );
    // The placeholder still keeps it out of the import flow.
    expect(cloudflare?.importable).toBe(false);
  });

  test("detects keyless providers", () => {
    const { merged } = realMerged();
    const keyless = merged.filter((provider) => !provider.requiresKey).map((provider) => provider.name).sort();
    // Kilo's gateway answers a keyless caller with a free model and OVH's
    // free tier is anonymous; LLM7 ended its keyless access, so it is not
    // one of them however its notes read.
    expect(keyless).toEqual(["Kilo Code", "OVHcloud AI Endpoints"]);
    expect(merged.find((provider) => provider.id === "llm7-io")?.requiresKey).toBe(true);
    expect(merged.find((provider) => provider.id === "groq")?.requiresKey).toBe(true);
    expect(merged.find((provider) => provider.id === "openrouter")?.requiresKey).toBe(true);
  });

  test("every provider has valid URLs and importability flags", () => {
    const { merged } = realMerged();
    for (const provider of merged) {
      expect(provider.id).toMatch(/^[a-z0-9-]+$/);
      expect(provider.name.length).toBeGreaterThan(0);
      expect(provider.sources.length).toBeGreaterThan(0);
      expect(Array.isArray(provider.models)).toBe(true);
      expect(new Set(provider.models).size).toBe(provider.models.length);
      if (provider.baseUrl) {
        expect(provider.baseUrl.startsWith("https://")).toBe(true);
        expect(provider.baseUrl.endsWith("/")).toBe(false);
      }
      if (provider.keysUrl) expect(provider.keysUrl.startsWith("https://")).toBe(true);
      if (provider.websiteUrl) expect(provider.websiteUrl.startsWith("https://")).toBe(true);
      if (provider.importable) {
        expect(provider.baseUrl).toBeTruthy();
        expect(provider.baseUrl.includes("{")).toBe(false);
        expect(() => new URL(provider.baseUrl)).not.toThrow();
      } else {
        expect(provider.importBlockedReason.length).toBeGreaterThan(0);
      }
    }

    const blocked = merged.filter((provider) => !provider.importable);
    expect(blocked.map((provider) => provider.id).sort()).toEqual([
      "cline",
      "cloudflare-workers-ai",
      "perch-ai",
    ]);
    expect(blocked.find((provider) => provider.id === "cloudflare-workers-ai")?.importBlockedReason).toContain(
      "placeholder",
    );
  });

  test("builds a Magpie import link with name, chat base URL and models", () => {
    const { merged } = realMerged();
    const groq = merged.find((provider) => provider.id === "groq");
    expect(groq).toBeDefined();
    const link = buildImportLink(groq!);
    expect(link.startsWith("magpie://import?")).toBe(true);
    const parsed = new URL(link);
    expect(parsed.hostname).toBe("import");
    expect(parsed.searchParams.get("name")).toBe("Groq");
    expect(parsed.searchParams.get("id")).toBe("groq");
    expect(parsed.searchParams.get("chat")).toBe("https://api.groq.com/openai/v1");
    expect(parsed.searchParams.get("models")).toBe(groq!.models.join(","));
    expect(parsed.searchParams.get("keys")).toBe("https://console.groq.com/keys");
    expect(parsed.searchParams.get("website")).toBe("https://api.groq.com");
    expect(parsed.searchParams.get("key")).toBeNull();

    const gemini = merged.find((provider) => provider.id === "google-gemini");
    const geminiLink = new URL(buildImportLink(gemini!));
    // The OpenAI-compatible endpoint is an ordinary chat base URL.
    expect(geminiLink.searchParams.get("chat")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai",
    );
    expect(geminiLink.searchParams.get("gemini")).toBeNull();

    const cloudflare = merged.find((provider) => provider.id === "cloudflare-workers-ai");
    expect(() => buildImportLink(cloudflare!)).toThrow();
  });
});

describe("fetchText timeout", () => {
  test("aborts a slow request after the configured timeout", async () => {
    const fakeFetch = ((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
    }) as unknown as typeof fetch;
    await expect(fetchText("https://example.test/slow", { fetchImpl: fakeFetch, timeoutMs: 30 })).rejects.toThrow(
      /timed out after 30ms/,
    );
  });
});
