import type { Provider } from "./types.ts";

export const IMPORT_SCHEME = "magpie://import";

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
 */
export function buildImportLink(provider: Provider): string {
  if (!provider.importable || !provider.baseUrl) {
    throw new Error(provider.importBlockedReason || "Provider cannot be imported");
  }

  const params: Array<[string, string]> = [];
  const add = (key: string, value: string) => {
    if (value) params.push([key, value]);
  };

  add("name", provider.name.slice(0, 80));
  add("id", provider.id);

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

  const models = provider.models.slice(0, 200);
  if (models.length) add("models", models.join(","));
  add("website", provider.websiteUrl);
  add("keys", provider.keysUrl);
  // Magpie downloads the picture once, after the user confirms the import,
  // and keeps it beside the provider.
  add("icon", provider.iconUrl);

  const query = params
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  return `${IMPORT_SCHEME}?${query}`;
}
