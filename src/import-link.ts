import type { Provider } from "./types.ts";
import { isHttpsUrl } from "./util.ts";

export const IMPORT_SCHEME = "magpie://import";

export interface ImportLinkOverrides {
  id?: string;
  name?: string;
}

/**
 * Builds the native Magpie import link for a provider.
 *
 * Magpie parses name, id, chat/gemini, models, website, keys and icon
 * (see internal/provider/importurl.go). Nothing is saved until the user
 * confirms in Magpie's import dialog.
 *
 * A keyless provider (requiresKey false) is linked without a key= value:
 * Magpie's Add button asks for a name only, an empty key is saved, and a
 * provider with an empty key sends no Authorization header at all
 * (internal/provider AuthHeaders) — which is what these endpoints were
 * verified to need. A placeholder key such as "unused" would be sent as
 * "Bearer unused" and refused by them, so no key is ever added here.
 *
 * `keys=` is sent whenever no key is prefilled and the provider has a
 * plain HTTPS key/docs page: Magpie's import dialog draws its "Get a key"
 * link from it.
 */
export function buildImportLink(provider: Provider, overrides: ImportLinkOverrides = {}): string {
  if (!provider.importable || !provider.baseUrl) {
    throw new Error(provider.importBlockedReason || "Provider cannot be imported");
  }

  const params: Array<[string, string]> = [];
  const add = (key: string, value: string) => {
    if (value) params.push([key, value]);
  };

  add("name", (overrides.name || provider.name).slice(0, 80));
  add("id", overrides.id || provider.id);

  // Magpie appends /chat/completions to the chat base URL, so a Gemini
  // native endpoint (/v1beta) belongs in its own parameter, while Gemini's
  // OpenAI-compatible endpoint (/v1beta/openai) is an ordinary chat URL.
  const isGeminiNative =
    /\/v1beta\/?$/i.test(provider.baseUrl) &&
    !/\/openai\/?$/i.test(provider.baseUrl) &&
    provider.protocols.some((protocol) => /google gemini native|gemini native/i.test(protocol));
  if (isGeminiNative) {
    add("gemini", provider.baseUrl);
  } else {
    add("chat", provider.baseUrl);
  }

  // Magpie accepts 200 models in an import link; a short, deduplicated
  // list keeps the link and its dialog small. The live lists are far
  // shorter, so this cap only guards a source that grows an enormous one.
  const models = provider.models.slice(0, 200);
  if (models.length) add("models", models.join(","));
  add("website", provider.websiteUrl);
  // No key= is prefilled by this page, so the dialog needs the key page.
  // Only a plain HTTPS page is sent: Magpie refuses anything else and the
  // card's Get Key button uses the same URL.
  if (isHttpsUrl(provider.keysUrl)) add("keys", provider.keysUrl);
  // Magpie downloads the picture once, after the user confirms the import,
  // and keeps it beside the provider.
  add("icon", provider.iconUrl);

  const query = params
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `${IMPORT_SCHEME}?${query}`;
}
