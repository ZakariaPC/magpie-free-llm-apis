import type { Provider } from "./types.ts";

/**
 * Remaps listings that point at a mainland-China endpoint to the
 * international platform of the same vendor, when one exists that works
 * with a global login.
 *
 * A name never triggers this on its own — only a listing whose endpoints
 * are all on .cn domains is the mainland tier, and only vendors with a
 * verified international platform are remapped. Everything else (ModelScope,
 * SiliconFlow's `.cn` platform, ...) keeps its `.cn` endpoints and is left
 * to the China-only filter.
 */

const ZAI_INTERNATIONAL = {
  baseUrl: "https://api.z.ai/api/paas/v4",
  websiteUrl: "https://z.ai",
  keysUrl: "https://z.ai/manage-apikey/apikey-list",
};

/**
 * The free Flash models verified live against Z.ai's international pricing
 * page (docs.z.ai/guides/overview/pricing, 2026-12-18): all three are
 * listed as Free with no retirement notice.
 */
const ZAI_VERIFIED_MODELS = ["glm-4.7-flash", "glm-4.5-flash", "glm-4.6v-flash"];

// Worded so the China-only note patterns in src/filters.ts cannot read it
// as a mainland restriction: this note says the opposite.
const ZAI_REMAP_NOTE =
  "Uses Z.ai's international platform (api.z.ai): a global account works — " +
  "sign in with email/Google/GitHub, no payment card needed.";

const ZAI_NAME_PATTERNS = [/^z ?ai\b/i, /^z\.ai\b/i, /^zhipu\b/i, /^bigmodel\b/i, /^zai\b/i];

function matchesName(provider: Provider, patterns: RegExp[]): boolean {
  for (const value of [provider.name, provider.id, ...(provider.aliases || [])]) {
    const name = String(value || "").trim();
    if (!name) continue;
    for (const pattern of patterns) {
      if (pattern.test(name)) return true;
    }
  }
  return false;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isChinaHost(url: string): boolean {
  const host = hostOf(url);
  return Boolean(host) && (host === "cn" || host.endsWith(".cn") || host.endsWith(".com.cn"));
}

/**
 * Whether the provider points only at mainland endpoints (or nowhere at
 * all) — the case a remap can rescue.
 */
function onlyChinaEndpoints(provider: Provider): boolean {
  const urls = [provider.baseUrl, provider.keysUrl, provider.websiteUrl].filter(Boolean);
  if (!urls.length) return true;
  return !urls.some((url) => Boolean(hostOf(url)) && !isChinaHost(url));
}

/**
 * Applies every known remap. Returns the providers unchanged unless a rule
 * matched, in which case the card gains the international endpoints and a
 * note saying so.
 */
export function applyInternationalRemaps(providers: Provider[]): Provider[] {
  return providers.map((provider) => {
    if (!matchesName(provider, ZAI_NAME_PATTERNS)) return provider;
    if (!onlyChinaEndpoints(provider)) return provider;

    const models = uniqueModels([...provider.models, ...ZAI_VERIFIED_MODELS]);
    const remapped: Provider = {
      ...provider,
      baseUrl: ZAI_INTERNATIONAL.baseUrl,
      openAiBaseUrl: "",
      keysUrl: ZAI_INTERNATIONAL.keysUrl,
      websiteUrl: ZAI_INTERNATIONAL.websiteUrl,
      country: "",
      models,
      modelDetails: mergeModelDetails(provider.modelDetails, models),
      notes: provider.notes ? `${provider.notes} · ${ZAI_REMAP_NOTE}` : ZAI_REMAP_NOTE,
    };
    return remapped;
  });
}

function uniqueModels(models: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const model of models) {
    const key = model.toLowerCase();
    if (!model || seen.has(key)) continue;
    seen.add(key);
    out.push(model);
  }
  return out;
}

function mergeModelDetails(details: Provider["modelDetails"], models: string[]): Provider["modelDetails"] {
  const existing = new Map(details.map((detail) => [detail.id, detail]));
  return models.map((id) => existing.get(id) ?? { id });
}
