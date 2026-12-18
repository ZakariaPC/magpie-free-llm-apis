import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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
import { isUsableBaseUrl, mergeProviders, preferredBaseUrl } from "../src/merge.ts";
import { buildImportLink } from "../src/import-link.ts";
import { applyFilters, confirmCardRequired, creditCardColumnValue, isChinaOnly, isUnusable, requiresCreditCard } from "../src/filters.ts";
import { isKeyless } from "../src/merge.ts";
import { applyInternationalRemaps } from "../src/remap.ts";
import { brandDomain, iconUrl, rootDomain } from "../src/icons.ts";
import type { Provider } from "../src/types.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

function realMerged(): Provider[] {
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
    iconUrl: "",
    cardRequired: null,
    phoneRequired: null,
    category: "ongoing",
    endsOn: "",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Fix 1: OpenAI-compatible detection
// ---------------------------------------------------------------------------

describe("fix 1: OpenAI-compatible detection", () => {
  test("a valid /v1 endpoint is importable without an OpenAI keyword in the notes", () => {
    const merged = mergeProviders(
      normalizeMnfst({
        lastUpdated: "2026-01-01",
        providers: [
          {
            name: "Plain API",
            baseUrl: "https://api.plain.example/v1",
            url: "https://plain.example/keys",
            description: "A free tier.",
            models: [{ id: "plain-1" }],
          },
        ],
      }),
    );
    expect(merged[0].importable).toBe(true);
    expect(merged[0].importBlockedReason).toBe("");
  });

  test("a provider whose source says its API is not OpenAI-compatible is still offered", () => {
    const odd = provider({
      id: "odd",
      name: "Odd",
      baseUrl: "https://api.odd.example/v1",
      protocols: ["Odd REST API (not OpenAI-compatible)"],
    });
    const finalized = mergeProviders([odd])[0];
    expect(finalized.importable).toBe(true);
    expect(finalized.importBlockedReason).toBe("");
  });

  test("prefers the OpenAI-compatible base URL over the native one", () => {
    const native = provider({
      id: "cohere",
      name: "Cohere",
      baseUrl: "https://api.cohere.com/v2",
      openAiBaseUrl: "https://api.cohere.ai/compatibility/v1",
    });
    expect(preferredBaseUrl(native)).toBe("https://api.cohere.ai/compatibility/v1");

    const merged = mergeProviders([native]);
    expect(merged[0].baseUrl).toBe("https://api.cohere.ai/compatibility/v1");
    expect(merged[0].importable).toBe(true);
  });

  test("the real dataset offers Cohere, Gemini and Cloudflare's compatible endpoints", () => {
    const merged = realMerged();
    const cohere = merged.find((item) => item.id === "cohere");
    expect(cohere?.baseUrl).toBe("https://api.cohere.ai/compatibility/v1");
    expect(cohere?.importable).toBe(true);

    const gemini = merged.find((item) => item.id === "google-gemini");
    expect(gemini?.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
    expect(gemini?.importable).toBe(true);

    const cloudflare = merged.find((item) => item.id === "cloudflare-workers-ai");
    expect(cloudflare?.openAiBaseUrl).toContain("/ai/v1");
  });

  test("only a provider with no usable endpoint cannot be added", () => {
    const noUrl = mergeProviders([provider({ baseUrl: "", openAiBaseUrl: "" })])[0];
    expect(noUrl.importable).toBe(false);
    expect(noUrl.importBlockedReason).toContain("No public API base URL");

    const placeholder = mergeProviders([
      provider({ baseUrl: "https://api.acme.example/accounts/{account_id}/ai/run" }),
    ])[0];
    expect(placeholder.importable).toBe(false);
    expect(placeholder.importBlockedReason).toContain("placeholder");

    const plainHttp = mergeProviders([provider({ baseUrl: "http://api.acme.example/v1" })])[0];
    expect(plainHttp.importable).toBe(false);
  });

  test("isUsableBaseUrl accepts plain https endpoints and rejects placeholders", () => {
    expect(isUsableBaseUrl("https://api.acme.example/v1")).toBe(true);
    expect(isUsableBaseUrl("https://api.acme.example/v1beta/openai")).toBe(true);
    expect(isUsableBaseUrl("https://api.acme.example/a/{id}/b")).toBe(false);
    expect(isUsableBaseUrl("http://api.acme.example/v1")).toBe(false);
    expect(isUsableBaseUrl("http://127.0.0.1:1234/v1")).toBe(true);
    expect(isUsableBaseUrl("")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Fix 2: provider icons and the icon= parameter
// ---------------------------------------------------------------------------

describe("fix 2: provider icons", () => {
  test("derives the brand domain from the website or key page", () => {
    expect(rootDomain("https://api.groq.com/openai/v1")).toBe("groq.com");
    expect(rootDomain("https://console.groq.com/keys")).toBe("groq.com");
    expect(rootDomain("https://dashboard.cohere.com/api-keys")).toBe("cohere.com");
    expect(rootDomain("https://build.nvidia.com/explore/discover")).toBe("nvidia.com");
    expect(rootDomain("https://aistudio.google.com/app/apikey")).toBe("aistudio.google.com");
  });

  test("uses the known overrides for brands whose API host differs", () => {
    expect(brandDomain(provider({ websiteUrl: "", keysUrl: "https://generativelanguage.googleapis.com/x" }))).toBe(
      "ai.google.dev",
    );
    expect(brandDomain(provider({ websiteUrl: "", keysUrl: "https://build.nvidia.com/settings/api-keys" }))).toBe(
      "nvidia.com",
    );
    expect(brandDomain(provider({ websiteUrl: "", keysUrl: "https://console.groq.com/keys" }))).toBe("groq.com");
    expect(brandDomain(provider({ websiteUrl: "", keysUrl: "https://dash.cloudflare.com/profile/api-tokens" }))).toBe(
      "cloudflare.com",
    );
    expect(brandDomain(provider({ websiteUrl: "", keysUrl: "https://app.kilo.ai/profile" }))).toBe("kilo.ai");
    expect(brandDomain(provider({ websiteUrl: "", keysUrl: "https://openrouter.ai/keys" }))).toBe("openrouter.ai");
    expect(brandDomain(provider({ websiteUrl: "", keysUrl: "https://console.mistral.ai/api-keys" }))).toBe("mistral.ai");
    expect(brandDomain(provider({ websiteUrl: "", keysUrl: "https://www.ovhcloud.com/en/x" }))).toBe("ovhcloud.com");
  });

  test("builds a favicon service URL for the brand domain", () => {
    const url = iconUrl(provider({ websiteUrl: "https://acme.example", keysUrl: "https://acme.example/keys" }));
    expect(url).toBe("https://www.google.com/s2/favicons?domain=acme.example&sz=128");
  });

  test("every provider in the real dataset gets an icon URL", () => {
    const merged = realMerged();
    for (const item of merged) {
      if (!item.baseUrl && !item.keysUrl) continue;
      expect(item.iconUrl.startsWith("https://www.google.com/s2/favicons?domain=")).toBe(true);
      expect(item.iconUrl).toContain("&sz=128");
    }
    const nvidia = merged.find((item) => item.id === "nvidia-nim");
    expect(nvidia?.iconUrl).toContain("domain=nvidia.com");
  });

  test("the import link carries the icon, URL-encoded", () => {
    const item = mergeProviders([provider({ iconUrl: "https://www.google.com/s2/favicons?domain=acme.example&sz=128" })])[0];
    const link = buildImportLink(item);
    expect(link).toContain("icon=https%3A%2F%2Fwww.google.com%2Fs2%2Ffavicons%3Fdomain%3Dacme.example%26sz%3D128");

    const parsed = new URL(link);
    expect(parsed.searchParams.get("icon")).toBe(
      "https://www.google.com/s2/favicons?domain=acme.example&sz=128",
    );
  });

  test("the import link of a real provider carries an https icon URL", () => {
    const merged = realMerged();
    const groq = merged.find((item) => item.id === "groq");
    const parsed = new URL(buildImportLink(groq!));
    const icon = parsed.searchParams.get("icon");
    expect(icon).toBeTruthy();
    expect(icon?.startsWith("https://")).toBe(true);
    expect(new URL(icon!).protocol).toBe("https:");
  });
});

// ---------------------------------------------------------------------------
// Fix 3: China-only providers
// ---------------------------------------------------------------------------

describe("fix 3: mainland-China-only providers are excluded, international ones kept", () => {
  test("a provider on .cn endpoints with nothing international is excluded", () => {
    expect(isChinaOnly(provider({ country: "CN", baseUrl: "https://open.bigmodel.cn/api/paas/v4", keysUrl: "", websiteUrl: "" }))).toBe(true);
    expect(isChinaOnly(provider({ country: "CN", baseUrl: "https://api.siliconflow.cn/v1", keysUrl: "", websiteUrl: "" }))).toBe(true);
    expect(isChinaOnly(provider({ baseUrl: "", keysUrl: "https://modelscope.cn/my/myaccesstoken", websiteUrl: "" }))).toBe(true);
    expect(isChinaOnly(provider({ baseUrl: "", keysUrl: "", websiteUrl: "https://api.siliconflow.cn/v1" }))).toBe(true);
  });

  test("a CN country code or vendor name alone never excludes", () => {
    const international = {
      baseUrl: "https://api.z.ai/api/paas/v4",
      keysUrl: "https://z.ai/manage-apikey/apikey-list",
      websiteUrl: "https://z.ai",
    };
    expect(isChinaOnly(provider({ country: "CN", ...international }))).toBe(false);
    expect(isChinaOnly(provider({ country: "CN" }))).toBe(false);
    expect(isChinaOnly(provider({ country: "US" }))).toBe(false);
    expect(
      isChinaOnly(provider({ id: "z-ai-zhipu-ai", name: "Z AI (Zhipu AI)", country: "CN", ...international })),
    ).toBe(false);
    expect(
      isChinaOnly(provider({ id: "siliconflow", name: "SiliconFlow", baseUrl: "https://api.siliconflow.com/v1" })),
    ).toBe(false);
  });

  test("a provider with both a .cn and an international endpoint is kept", () => {
    expect(
      isChinaOnly(
        provider({
          baseUrl: "https://api-inference.modelscope.cn/v1",
          websiteUrl: "https://modelscope.example",
        }),
      ),
    ).toBe(false);
  });

  test("notes about China-only access exclude a provider", () => {
    expect(isChinaOnly(provider({ notes: "Requires real-name verification." }))).toBe(true);
    expect(isChinaOnly(provider({ notes: "Requires binding an account with real-name (ID) verification." }))).toBe(true);
    expect(isChinaOnly(provider({ notes: "China only, real-name verification needed." }))).toBe(true);
    expect(isChinaOnly(provider({ notes: "实名认证 required." }))).toBe(true);
    expect(isChinaOnly(provider({ notes: "A mainland China service." }))).toBe(true);
    expect(isChinaOnly(provider({ notes: "Requires a Chinese phone number." }))).toBe(true);
  });

  test("the real dataset drops ModelScope and SiliconFlow but keeps Z.ai remapped", () => {
    const merged = realMerged();
    const filtered = applyFilters(merged);
    const dropped = filtered.chinaOnly.map((item) => item.name).sort();
    expect(dropped).toEqual(["ModelScope", "SiliconFlow"]);
    expect(filtered.kept.map((item) => item.id)).not.toContain("modelscope");
    expect(filtered.kept.map((item) => item.id)).not.toContain("siliconflow");

    // The Z.ai listing was remapped onto the international platform and
    // merged with the hub's own international entry.
    const zai = filtered.kept.find((item) => item.id === "z-ai-zhipu-ai");
    expect(zai).toBeDefined();
    expect(zai?.baseUrl).toBe("https://api.z.ai/api/paas/v4");
    expect(zai?.keysUrl).toBe("https://z.ai/manage-apikey/apikey-list");
    expect(zai?.websiteUrl).toBe("https://z.ai");
    expect(zai?.sources).toEqual(["mnfst", "open-free-llm-api", "free-llm-api-hub"]);
    expect(zai?.models).toContain("glm-4.7-flash");
    expect(zai?.notes).toContain("international platform");
  });
});

describe("fix 3b: the Z.ai remap", () => {
  test("remaps a bigmodel.cn listing onto the international platform", () => {
    const cn = provider({
      id: "z-ai-zhipu-ai",
      name: "Z AI (Zhipu AI)",
      country: "CN",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4",
      keysUrl: "https://open.bigmodel.cn/usercenter/apikeys",
      websiteUrl: "",
      models: ["glm-4.7-flash"],
    });
    const [remapped] = applyInternationalRemaps([cn]);
    expect(remapped.baseUrl).toBe("https://api.z.ai/api/paas/v4");
    expect(remapped.keysUrl).toBe("https://z.ai/manage-apikey/apikey-list");
    expect(remapped.websiteUrl).toBe("https://z.ai");
    expect(remapped.country).toBe("");
    expect(remapped.models).toEqual(expect.arrayContaining(["glm-4.7-flash", "glm-4.5-flash", "glm-4.6v-flash"]));
    expect(remapped.notes).toContain("international platform");
    expect(isChinaOnly(remapped)).toBe(false);
  });

  test("leaves a provider that already serves an international endpoint alone", () => {
    const hubEntry = provider({
      id: "zai-glm",
      name: "Z.ai (Zhipu AI / GLM)",
      baseUrl: "https://api.z.ai/api/paas/v4",
      keysUrl: "https://z.ai/manage-apikey/apikey-list",
    });
    const [unchanged] = applyInternationalRemaps([hubEntry]);
    expect(unchanged.baseUrl).toBe("https://api.z.ai/api/paas/v4");
    expect(unchanged.notes).not.toContain("international platform");
  });

  test("never remaps a non-Z.ai provider", () => {
    const other = provider({ name: "ModelScope", baseUrl: "https://api-inference.modelscope.cn/v1" });
    const [unchanged] = applyInternationalRemaps([other]);
    expect(unchanged.baseUrl).toBe("https://api-inference.modelscope.cn/v1");
  });
});

// ---------------------------------------------------------------------------
// Fix 4: providers that need a payment card
// ---------------------------------------------------------------------------

describe("fix 4: card-required providers are excluded", () => {
  test("a Credit Card column that says Yes is excluded", () => {
    expect(requiresCreditCard(provider({ creditCard: "Yes" }))).toBe(true);
    expect(requiresCreditCard(provider({ creditCard: "Required" }))).toBe(true);
    expect(requiresCreditCard(provider({ creditCard: "Card required" }))).toBe(true);
    expect(requiresCreditCard(provider({ creditCard: "💳" }))).toBe(true);
    expect(requiresCreditCard(provider({ creditCard: "No" }))).toBe(false);
    expect(requiresCreditCard(provider({ creditCard: "Registration" }))).toBe(false);
    expect(requiresCreditCard(provider({ creditCard: "Phone verification" }))).toBe(false);
  });

  test("notes about a payment card are excluded", () => {
    for (const notes of [
      "Permanent free tier. API access requires verifying a payment card, which is never charged.",
      "Permanent free tier: 3M tokens every 30 days, after a card check (nothing charged).",
      "A credit card required for the free tier.",
      "Requires a credit card to sign up.",
      "You need to add a card first.",
      "A card on file is needed.",
      "A debit card is required.",
      "Billing required for the free tier.",
    ]) {
      expect(requiresCreditCard(provider({ notes }))).toBe(true);
    }
  });

  test("negative phrases are not read as a card requirement", () => {
    for (const notes of [
      "Free tier, no credit card.",
      "Permanent free tier, no credit card required.",
      "Free tier, no card required.",
      "Free without a credit card.",
      "Free without credit card.",
      "10,000 Neurons/day free, no credit card required.",
      "17 free models (marked with `:free` suffix). OpenAI SDK-compatible.",
      "Free with NVIDIA Developer Program membership. 100+ models.",
    ]) {
      expect(requiresCreditCard(provider({ notes }))).toBe(false);
    }
  });

  test("a negated phrase does not hide a later card requirement", () => {
    const notes =
      "Free usage on five open models with a GitHub sign-in, no credit card required " +
      "(the no-card free usage applies to GitHub sign-ins only; a Google sign-up needs a card on file).";
    expect(requiresCreditCard(provider({ notes }))).toBe(true);
  });

  test("a tristate card_required of true excludes, null does not", () => {
    expect(requiresCreditCard(provider({ cardRequired: true }))).toBe(true);
    expect(requiresCreditCard(provider({ cardRequired: false }))).toBe(false);
    expect(requiresCreditCard(provider({ cardRequired: null }))).toBe(false);
    // A "No" column does not override notes that say a card check happens.
    expect(requiresCreditCard(provider({ cardRequired: false, notes: "Starts after a card check." }))).toBe(true);
  });

  test("an explicit no-card statement wins over an ambiguous card mention", () => {
    // Gonka Broker: mnfst says "no credit card required", the hub's note
    // mentions adding a card only for top-ups, and card_required is false.
    expect(
      requiresCreditCard(
        provider({
          cardRequired: false,
          creditCard: "No",
          notes:
            'Permanent free tier, no credit card required; phone verification required. ' +
            'The free-tier page says "No card at any step" (the home page summary mentions adding a card, which applies to top-ups).',
        }),
      ),
    ).toBe(false);
    // "No login or credit card is required" is a no-card phrase, not a requirement.
    expect(
      requiresCreditCard(
        provider({ cardRequired: null, creditCard: "", notes: 'The FAQ says "No login or credit card is required for basic testing."' }),
      ),
    ).toBe(false);
    expect(confirmCardRequired(provider({ cardRequired: null, creditCard: "", notes: 'No card at any step.' }))).toBe(false);
  });

  test("confirmCardRequired resolves the tristate from every signal", () => {
    expect(confirmCardRequired(provider({ cardRequired: null, creditCard: "No" }))).toBe(false);
    expect(confirmCardRequired(provider({ cardRequired: null, creditCard: "Yes" }))).toBe(true);
    expect(confirmCardRequired(provider({ cardRequired: null, creditCard: "" }))).toBe(null);
    expect(confirmCardRequired(provider({ cardRequired: null, notes: "Free tier, no credit card." }))).toBe(false);
    expect(confirmCardRequired(provider({ cardRequired: null, notes: "Requires a credit card." }))).toBe(true);
    expect(confirmCardRequired(provider({ cardRequired: false }))).toBe(false);
    expect(confirmCardRequired(provider({ cardRequired: true }))).toBe(true);
    expect(creditCardColumnValue("No")).toBe(false);
    expect(creditCardColumnValue("Yes")).toBe(true);
    expect(creditCardColumnValue("Phone verification")).toBe(false);
    expect(creditCardColumnValue("Registration")).toBe(false);
    expect(creditCardColumnValue("")).toBe(null);
    expect(creditCardColumnValue("-")).toBe(null);
    expect(creditCardColumnValue("Card required")).toBe(true);
  });

  test("the real dataset drops Aion Labs and AxForge but keeps the card-free providers", () => {
    const merged = realMerged();
    const filtered = applyFilters(merged);
    const dropped = filtered.cardRequired.map((item) => item.name).sort();
    expect(dropped).toContain("Aion Labs");
    expect(dropped).toContain("AxForge");

    const keptIds = filtered.kept.map((item) => item.id);
    expect(keptIds).not.toContain("aion-labs");
    expect(keptIds).not.toContain("axforge");

    for (const id of ["groq", "openrouter", "nvidia-nim", "cohere", "google-gemini"]) {
      expect(keptIds).toContain(id);
    }
  });
});

// ---------------------------------------------------------------------------
// Fix 5: providers with nothing actionable
// ---------------------------------------------------------------------------

describe("fix 5: unusable providers are excluded", () => {
  test("a provider with no endpoint, no site and no key page is unusable", () => {
    expect(
      isUnusable(provider({ baseUrl: "", websiteUrl: "", keysUrl: "", importable: false, importBlockedReason: "No public API base URL listed" })),
    ).toBe(true);
  });

  test("a provider with a real site but no usable endpoint is not unusable", () => {
    // Cloudflare's compatible URL keeps an {account_id} placeholder, so it
    // cannot be added — but its key page is real and stays reachable.
    expect(
      isUnusable(provider({ baseUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run", importable: false })),
    ).toBe(false);
    expect(isUnusable(provider({ baseUrl: "", keysUrl: "https://acme.example/keys", importable: false }))).toBe(false);
    expect(isUnusable(provider({ importable: true }))).toBe(false);
  });

  test("the real dataset drops Cline and Perch AI", () => {
    const merged = realMerged();
    const filtered = applyFilters(merged);
    const unusable = filtered.unusable.map((item) => item.name).sort();
    expect(unusable).toEqual(["Cline", "Perch AI"]);

    const keptIds = filtered.kept.map((item) => item.id);
    expect(keptIds).not.toContain("cline");
    expect(keptIds).not.toContain("perch-ai");

    // every card left on the page can be acted on: added, or at least opened
    for (const item of filtered.kept) {
      expect(item.importable || item.keysUrl || item.websiteUrl).toBeTruthy();
    }
  });
});

// ---------------------------------------------------------------------------
// Fix 6: keyless detection verified against the live endpoints
// ---------------------------------------------------------------------------

describe("fix 6: verified keyless detection", () => {
  test("the real dataset keeps Kilo Code and OVHcloud keyless and LLM7 not", () => {
    const merged = realMerged();
    const kilo = merged.find((item) => item.id === "kilo-code");
    expect(kilo?.requiresKey).toBe(false);

    const ovh = merged.find((item) => item.id === "ovhcloud-ai-endpoints");
    expect(ovh?.requiresKey).toBe(false);

    // LLM7's sources' notes still say its turbo models answer with no key,
    // but the live API turns an empty or dummy key away with 401: a real
    // key is required now, so it stays out of the No Key Needed filter.
    const llm7 = merged.find((item) => item.id === "llm7-io");
    expect(llm7?.requiresKey).toBe(true);
  });

  test("a source that calls a provider keyless loses to a verified host", () => {
    expect(
      isKeyless(provider({ id: "llm7", name: "LLM7", baseUrl: "https://api.llm7.io/v1", notes: "answers with no key and no account" })),
    ).toBe(false);
  });

  test("a verified keyless host wins over missing notes", () => {
    expect(isKeyless(provider({ id: "kilo", name: "Kilo", baseUrl: "https://api.kilo.ai/api/gateway", notes: "" }))).toBe(true);
    expect(
      isKeyless(provider({ id: "ovh", name: "OVH", baseUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1", notes: "" })),
    ).toBe(true);
  });

  test("a keyless provider's import link carries no key at all", () => {
    // Magpie signs a provider added without a key by sending no
    // Authorization header, which the keyless endpoints answer. A
    // placeholder key would be sent as "Bearer unused" and refused.
    const merged = realMerged();
    for (const id of ["kilo-code", "ovhcloud-ai-endpoints"]) {
      const item = merged.find((provider) => provider.id === id);
      expect(item?.requiresKey).toBe(false);
      const parsed = new URL(buildImportLink(item!));
      expect(parsed.searchParams.get("key")).toBeNull();
      expect(parsed.searchParams.get("chat") || parsed.searchParams.get("gemini")).toBeTruthy();
    }
  });
});

// ---------------------------------------------------------------------------
// The filters together
// ---------------------------------------------------------------------------

describe("the filters together", () => {
  test("keep the providers that are neither China-only, card-required, retired nor unusable", () => {
    const merged = realMerged();
    const filtered = applyFilters(merged);
    expect(merged.length).toBe(29);
    expect(filtered.kept.length).toBe(16);
    // The six free tiers the samples still describe, retired by a live check.
    expect(filtered.retired.map((item) => item.name)).toEqual([
      "Chutes.ai",
      "Glhf.chat",
      "Grok (xAI)",
      "LLM7.io",
      "Mistral AI",
      "Ollama Cloud",
    ]);
    const total =
      filtered.kept.length +
      filtered.chinaOnly.length +
      filtered.cardRequired.length +
      filtered.unusable.length +
      filtered.retired.length;
    expect(total).toBe(29);
    // Every provider left out is accounted for, with its rule and reason.
    expect(filtered.excluded).toHaveLength(merged.length - filtered.kept.length);
    expect(filtered.excluded.every((item) => item.reason.length > 0 && item.rule.length > 0)).toBe(true);
  });

  test("every kept provider has a usable import link", () => {
    const { kept } = applyFilters(realMerged());
    for (const item of kept) {
      if (!item.importable) continue;
      const link = buildImportLink(item);
      expect(link.startsWith("magpie://import?")).toBe(true);
      const parsed = new URL(link);
      expect(parsed.searchParams.get("name")).toBeTruthy();
      expect(parsed.searchParams.get("chat") || parsed.searchParams.get("gemini")).toBeTruthy();
      expect(parsed.searchParams.get("icon")?.startsWith("https://")).toBe(true);
    }
  });
});
