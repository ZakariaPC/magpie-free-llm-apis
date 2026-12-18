import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ExtraProviderRaw, Provider } from "./types.ts";
import { cleanText, errorMessage, nameKeys, normalizeBaseUrl, normalizeWebUrl, slugify, uniqueStrings } from "./util.ts";

/**
 * The local curated provider file, loaded straight from disk by the host —
 * no network request — and merged into the dataset beside the live
 * sources. Manual notes and endpoints here win over whatever the live
 * sources say for the same provider.
 */
export const EXTRA_PROVIDERS_PATH = fileURLToPath(new URL("../data/extra-providers.json", import.meta.url));

export function loadExtraProviders(path = EXTRA_PROVIDERS_PATH): { providers: Provider[]; error: string } {
  if (!existsSync(path)) return { providers: [], error: "" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { providers: [], error: `extra-providers.json is not valid JSON: ${errorMessage(error)}` };
  }
  if (!Array.isArray(parsed)) {
    return { providers: [], error: "extra-providers.json must contain an array of providers" };
  }

  const providers: Provider[] = [];
  for (const raw of parsed as ExtraProviderRaw[]) {
    if (!raw || typeof raw !== "object") continue;
    const name = cleanText(raw.name);
    const baseUrl = normalizeBaseUrl(raw.baseUrl);
    if (!name || !baseUrl) continue;
    const models = uniqueStrings((Array.isArray(raw.models) ? raw.models : []).map((model) => cleanText(model)));
    providers.push({
      id: slugify(cleanText(raw.id) || name),
      name,
      baseUrl,
      keysUrl: normalizeWebUrl(raw.keysUrl),
      docsUrl: normalizeWebUrl(raw.docsUrl),
      websiteUrl: normalizeWebUrl(raw.websiteUrl),
      models,
      requiresKey: raw.requiresKey !== false,
      rateLimits: "",
      notes: cleanText(raw.notes),
      status: "",
      sources: ["custom"],
      aliases: nameKeys(name),
      modelDetails: models.map((id) => ({ id })),
      freeModelsCount: null,
      maxContext: null,
      protocols: [],
      creditCard: "",
      importable: false,
      importBlockedReason: "",
      country: "",
      openAiBaseUrl: "",
      iconUrl: "",
      cardRequired: null,
      phoneRequired: null,
      category: cleanText(raw.category),
    });
  }
  return { providers, error: "" };
}
