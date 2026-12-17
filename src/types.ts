export type SourceName = "mnfst" | "open-free-llm-api";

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

export interface SourceState {
  ok: boolean;
  url: string;
  error?: string;
  updatedAt?: string;
  count: number;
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
  };
  /** The providers the filters left out, and why. */
  filtered: {
    chinaOnly: string[];
    cardRequired: string[];
    unusable: string[];
  };
}
