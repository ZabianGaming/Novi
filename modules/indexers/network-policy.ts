import { isPrivateDestinationHost } from "../network/private-host.ts";
import { deploymentMode } from "../deployment/profile.ts";

export function assertSafeIndexerUrl(value: string, allowPrivateAddress: boolean): URL {
  if (deploymentMode() !== "cloud") return indexerUrl(value, allowPrivateAddress);
  try { return indexerUrl(value, false); }
  catch (error) { if (error instanceof IndexerPolicyError) throw new IndexerPolicyError(`Cloud indexers require a public HTTPS endpoint; private connectors require local Novi. ${error.message}`); throw error; }
}

/** Validate a stored connector without granting cloud network access. */
export function assertStoredIndexerUrl(value: string, allowPrivateAddress: boolean): URL { return indexerUrl(value, allowPrivateAddress); }

/** Also usable by a local preflight without changing its deployment mode. */
export function assertCloudIndexerUrl(value: string): URL { return indexerUrl(value, false); }

function indexerUrl(value: string, allowPrivateAddress: boolean): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new IndexerPolicyError("Indexer URL is invalid.");
  }

  if (url.protocol !== "https:" && !(allowPrivateAddress && url.protocol === "http:")) {
    throw new IndexerPolicyError("Public indexers must use HTTPS.");
  }
  if (url.username || url.password) throw new IndexerPolicyError("Credentials must not be embedded in the indexer URL.");

  const isPrivate = isPrivateDestinationHost(url.hostname);
  if (isPrivate && !allowPrivateAddress) throw new IndexerPolicyError("Private indexer addresses require an explicit local-connector allowlist.");

  return url;
}

export class IndexerPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IndexerPolicyError";
  }
}
