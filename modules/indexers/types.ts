export type IndexerProtocol = "torznab" | "newznab";
export type IndexerResultProtocol = IndexerProtocol | "native";

export interface IndexerDefinition {
  definitionId: string;
  name: string;
  protocol: IndexerResultProtocol | "cardigann";
  supportLevel: "native" | "compatible" | "catalog-only";
  defaultEnabled?: boolean;
  description: string;
  configurationHint: string;
  defaultCategories: readonly number[];
  capabilities: readonly string[];
}

export interface IndexerConfiguration {
  id: string;
  name: string;
  protocol: IndexerProtocol;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  priority: number;
  categories: number[];
  allowPrivateAddress: boolean;
}

export interface NormalizedIndexerResult {
  providerId: string;
  providerName: string;
  protocol: IndexerResultProtocol;
  resultId: string;
  title: string;
  publishedAt: string | null;
  size: number | null;
  categories: number[];
  seeders: number | null;
  peers: number | null;
  grabs: number | null;
  languageTags?: string[];
  /** Server-only acquisition reference. API routes must remove this field. */
  sourceUrl?: string;
}
