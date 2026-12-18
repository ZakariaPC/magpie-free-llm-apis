import type { Provider } from "./types.ts";
import { uniqueStrings } from "./util.ts";

/**
 * The brand domain of a provider, taken from its website or key page.
 *
 * API hosts carry a subdomain that says nothing about the brand
 * (api., console., build., platform., dashboard.), so those are dropped to
 * reach the domain the reader recognises.
 */
const API_SUBDOMAINS = new Set([
  "api",
  "app",
  "apps",
  "auth",
  "build",
  "chat",
  "cloud",
  "console",
  "dashboard",
  "docs",
  "gateway",
  "integrate",
  "keys",
  "open",
  "platform",
  "proxy",
  "playground",
  "settings",
  "studio",
  "web",
]);

/**
 * Brands whose API or key host differs from the domain a reader knows.
 * The value is the domain the icon is looked up for.
 */
const BRAND_DOMAIN_OVERRIDES: Record<string, string> = {
  "googleapis.com": "ai.google.dev",
  "generativelanguage.googleapis.com": "ai.google.dev",
  "aistudio.google.com": "ai.google.dev",
  "build.nvidia.com": "nvidia.com",
  "integrate.api.nvidia.com": "nvidia.com",
  "console.groq.com": "groq.com",
  "openrouter.ai": "openrouter.ai",
  "console.mistral.ai": "mistral.ai",
  "api.mistral.ai": "mistral.ai",
  "dashboard.cohere.com": "cohere.com",
  "api.cohere.com": "cohere.com",
  "api.cohere.ai": "cohere.com",
  "dash.cloudflare.com": "cloudflare.com",
  "api.cloudflare.com": "cloudflare.com",
  "app.kilo.ai": "kilo.ai",
  "api.kilo.ai": "kilo.ai",
  "ovhcloud.com": "ovhcloud.com",
  "oai.endpoints.kepler.ai.cloud.ovh.net": "ovhcloud.com",
  "integrate.api.nvidia.com.nvidia.com": "nvidia.com",
  "opencode.ai": "opencode.ai",
  "token.llm7.io": "llm7.io",
  "api.llm7.io": "llm7.io",
  "proxy.gonkabroker.com": "gonkabroker.com",
  "app.gonkabroker.com": "gonkabroker.com",
  "api.runcrate.ai": "runcrate.ai",
  "www.runcrate.ai": "runcrate.ai",
  "vaaya.ai": "vaaya.ai",
  "api.vaaya.ai": "vaaya.ai",
  "inpherio.co.uk": "inpherio.co.uk",
  "api.x.ai": "x.ai",
  "console.x.ai": "x.ai",
  "llm.chutes.ai": "chutes.ai",
  "chutes.ai": "chutes.ai",
  "glhf.chat": "glhf.chat",
  "ollama.com": "ollama.com",
  "api.openrouter.ai": "openrouter.ai",
  "opencode.ai/zen": "opencode.ai",
  "api.apihub.agnes-ai.com": "agnes-ai.com",
  "apihub.agnes-ai.com": "agnes-ai.com",
  "platform.agnes-ai.com": "agnes-ai.com",
  // Z.ai's international platform and the curated local entries.
  "api.z.ai": "z.ai",
  "z.ai": "z.ai",
  "api.xkiro.com": "xkiro.com",
  "xkiro.com": "xkiro.com",
  "api.siliconflow.com": "siliconflow.com",
  "cloud.siliconflow.com": "siliconflow.com",
  // The Free-LLM catalog lists a docs or a subdomain host as several
  // providers' page; the mark lives on the brand's own domain.
  "developer.amd.com": "amd.com",
  "inference.dahl.global": "dahl.global",
  "zro.moonmath.ai": "moonmath.ai",
  "ai-gateway.kilo.ai": "kilo.ai",
};

function hostOf(url: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * The root brand domain of a URL: the host without its API-ish subdomains.
 */
export function rootDomain(url: string): string {
  const host = hostOf(url);
  if (!host) return "";
  const labels = host.split(".").filter(Boolean);
  while (labels.length > 2 && API_SUBDOMAINS.has(labels[0])) labels.shift();
  return labels.join(".");
}

/**
 * The domain a provider's icon is looked up for: its website or key page,
 * reduced to the brand domain, with the known overrides applied.
 */
export function brandDomain(provider: Provider): string {
  const candidates = uniqueStrings([provider.websiteUrl, provider.keysUrl, provider.baseUrl]);
  for (const candidate of candidates) {
    const host = hostOf(candidate);
    if (!host) continue;
    const override = BRAND_DOMAIN_OVERRIDES[host];
    if (override) return override;
    const root = rootDomain(candidate);
    if (root) {
      const rootOverride = BRAND_DOMAIN_OVERRIDES[root];
      return rootOverride || root;
    }
  }
  return "";
}

/**
 * The icon URL for a provider: Google's favicon service, which answers with
 * a small picture of the site's own mark.
 */
export function iconUrl(provider: Provider): string {
  const domain = brandDomain(provider);
  if (!domain) return "";
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
}
