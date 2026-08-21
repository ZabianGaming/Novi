import type { IndexerConfiguration, IndexerProtocol } from "./types";

interface RawIndexerConfiguration {
  id?: unknown;
  name?: unknown;
  protocol?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  enabled?: unknown;
  priority?: unknown;
  categories?: unknown;
  allowPrivateAddress?: unknown;
}

export function getIndexerConfigurations(): IndexerConfiguration[] {
  const raw = process.env.NOVI_INDEXERS_JSON?.trim();
  if (!raw) return [];

  let values: unknown;
  try {
    values = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!Array.isArray(values)) return [];
  return values.flatMap((value, index) => normalizeConfiguration(value, index));
}

function normalizeConfiguration(value: unknown, index: number): IndexerConfiguration[] {
  if (!value || typeof value !== "object") return [];
  const input = value as RawIndexerConfiguration;
  if (!isProtocol(input.protocol) || typeof input.baseUrl !== "string" || typeof input.apiKey !== "string") return [];

  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : `Indexer ${index + 1}`;
  const id = typeof input.id === "string" && /^[a-z][a-z0-9-]{1,63}$/.test(input.id) ? input.id : `indexer-${index + 1}`;
  const categories = Array.isArray(input.categories)
    ? input.categories.filter((category): category is number => Number.isSafeInteger(category) && category > 0)
    : [];

  return [{
    id,
    name,
    protocol: input.protocol,
    baseUrl: input.baseUrl.trim(),
    apiKey: input.apiKey.trim(),
    enabled: input.enabled !== false,
    priority: typeof input.priority === "number" && Number.isFinite(input.priority) ? input.priority : 25,
    categories,
    allowPrivateAddress: input.allowPrivateAddress === true,
  }];
}

function isProtocol(value: unknown): value is IndexerProtocol {
  return value === "torznab" || value === "newznab";
}
