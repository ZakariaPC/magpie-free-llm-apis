export type SourceName = "mnfst" | "open-free-llm-api" | "free-llm-api-hub" | "free-llm" | "custom";

export interface ModelDetail {
  id: string;
  name?: string;
  context?: string;
  maxOutput?: string;
  modality?: string;
  rateLimit?: string;
}

export interface Provider {
  id: string;
  name: string;
  baseUrl: string;
  keysUrl: string;
  /** The provider's human docs/signup page, when a source lists one. */
  docsUrl: string;
  websiteUrl: string;
  models: string[];
  requiresKey: boolean;
  rateLimits: string;
  notes: string;
  status: string;
  sources: SourceName[];
  aliases: string[];
  modelDetails: ModelDetail[];
  freeModelsCount: number | null;
  maxContext: number | null;
  protocols: string[];
  creditCard: string;
  importable: boolean;
  importBlockedReason: string;
  /** The provider's country code as the source lists it ("US", "CN", ...). */
  country: string;
  /** The OpenAI-compatible endpoint, when the source lists one besides the native one. */
  openAiBaseUrl: string;
  /** The icon URL the page shows and the import link hands Magpie. */
  iconUrl: string;
  /**
   * Whether the free tier requires a payment card: true = yes (the provider
   * is filtered out), false = no, null = the sources do not say (the page
   * shows a subtle "Card?" badge instead of guessing).
   */
  cardRequired: boolean | null;
  /** Whether signing up needs a (non-China) phone number; shown as a note, never hidden. */
  phoneRequired: boolean | null;
  /** "ongoing" for a renewable free tier, "trial" for one-time credits, "" when unknown. */
  category: string;
  /**
   * The date (YYYY-MM-DD) the provider stops serving requests, for a free
   * tier that is winding down; "" when the offer is open-ended. The page
   * warns about it, and the filters retire the provider once it has passed.
   */
  endsOn: string;
}

export interface MnfstModelRaw {
  id?: unknown;
  name?: unknown;
  context?: unknown;
  maxOutput?: unknown;
  modality?: unknown;
  rateLimit?: unknown;
}

export interface MnfstProviderRaw {
  name?: unknown;
  category?: unknown;
  country?: unknown;
  flag?: unknown;
  url?: unknown;
  baseUrl?: unknown;
  description?: unknown;
  footnoteRef?: unknown;
  models?: unknown;
}

export interface MnfstData {
  lastUpdated: string;
  providers: MnfstProviderRaw[];
}

export interface MnfstReadme {
  /** The OpenAI-compatible endpoint of each provider, by its normalized name. */
  openAiBaseUrls: Record<string, string>;
}

export interface OpenFreellmStatusProviderRaw {
  provider?: unknown;
  slug?: unknown;
  status?: unknown;
  free_models_count?: unknown;
  max_context?: unknown;
  verified_protocols?: unknown;
  tagline?: unknown;
  base_url?: unknown;
  api_key_url?: unknown;
}

export interface OpenFreellmStatus {
  catalog_updated_at: string;
  generated_at: string;
  providers: OpenFreellmStatusProviderRaw[];
}

export interface OpenFreellmQuickRefEntry {
  name: string;
  baseUrl: string;
  keysUrl: string;
  creditCard: string;
}

export interface OpenFreellmBestModelsEntry {
  name: string;
  models: string[];
  rateLimits: string[];
  maxContext: string;
}

export interface OpenFreellmDirectoryEntry {
  name: string;
  freeModels: string;
  creditCard: string;
  maxContext: string;
  modalities: string;
}

export interface OpenFreellmReadme {
  quickRef: Record<string, OpenFreellmQuickRefEntry>;
  bestModels: Record<string, OpenFreellmBestModelsEntry>;
  directory: Record<string, OpenFreellmDirectoryEntry>;
}

/** A provider row of pacocartones/free-llm-api-hub's dataset. */
export interface HubProviderRaw {
  slug?: unknown;
  name?: unknown;
  category?: unknown;
  free_type?: unknown;
  free_tier?: unknown;
  rate_limits?: unknown;
  notes?: unknown;
  expires?: unknown;
  docs_url?: unknown;
  keys_url?: unknown;
  playground_url?: unknown;
  modalities?: unknown;
  models_free?: unknown;
  openai_compatible?: unknown;
  openai_base_url?: unknown;
  phone_required?: unknown;
  card_required?: unknown;
  is_text_llm?: unknown;
  free_limits?: unknown;
  probe_status?: unknown;
  verified?: unknown;
}

export interface HubData {
  generated: string;
  providers: HubProviderRaw[];
}

/** A model row of nejib1/Free-LLM's catalog. */
export interface FreeLlmModelRaw {
  id?: unknown;
  key?: unknown;
  name?: unknown;
  kind?: unknown;
  context?: unknown;
}

/** A provider row of nejib1/Free-LLM's catalog (schema_version 2). */
export interface FreeLlmProviderRaw {
  slug?: unknown;
  name?: unknown;
  /** "API", "Proxy", "Trial Credits" or "Local" (software the user hosts). */
  type?: unknown;
  website?: unknown;
  base_url?: unknown;
  /** "truly_free" or "trial_credits". */
  free_tier?: unknown;
  /** "permanent", "renewable", "trial_credit" or null. */
  category?: unknown;
  /** "registration", "no", "phone_verification" or "credit_card". */
  signup_requirement?: unknown;
  /** The catalog's own flag: the row was checked against an official page. */
  verified?: unknown;
  rate_limit?: unknown;
  daily_limit?: unknown;
  credits?: unknown;
  openai_compatible?: unknown;
  openai_base_url?: unknown;
  models?: unknown;
}

export interface FreeLlmData {
  generated: string;
  updatedAt: string;
  schemaVersion: number;
  providers: FreeLlmProviderRaw[];
}

export interface SourceState {
  ok: boolean;
  url: string;
  error?: string;
  updatedAt?: string;
  count: number;
}

export interface ExtraProviderRaw {
  id?: unknown;
  name?: unknown;
  baseUrl?: unknown;
  websiteUrl?: unknown;
  keysUrl?: unknown;
  docsUrl?: unknown;
  models?: unknown;
  requiresKey?: unknown;
  cardRequired?: unknown;
  phoneRequired?: unknown;
  category?: unknown;
  notes?: unknown;
}

export interface Snapshot {
  providers: Provider[];
  updatedAt: string;
  fetchedAt: number;
  stale: boolean;
  fromCache: boolean;
  warnings: string[];
  sources: {
    mnfst: SourceState;
    openfreellm: SourceState;
    hub: SourceState;
    freellm: SourceState;
  };
  /** The providers the filters left out, by rule, and why each one was. */
  filtered: {
    chinaOnly: string[];
    cardRequired: string[];
    unusable: string[];
    retired: string[];
  };
  /** Every provider left out, with the exact reason and where it applies. */
  excluded: ExcludedProvider[];
}

export type ExclusionRule = "chinaOnly" | "cardRequired" | "unusable" | "retired";

export interface ExcludedProvider {
  id: string;
  name: string;
  rule: ExclusionRule;
  /** One sentence saying exactly what was found. */
  reason: string;
  /** Where a live check found it, when the reason rests on one. */
  evidence: string;
  /** When that check was made (YYYY-MM-DD). */
  checked: string;
}
