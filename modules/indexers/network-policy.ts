const blockedIpv4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
];

export function assertSafeIndexerUrl(value: string, allowPrivateAddress: boolean): URL {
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

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isPrivate = host === "localhost" || host === "::1" || host.endsWith(".local") || blockedIpv4.some((pattern) => pattern.test(host));
  if (isPrivate && !allowPrivateAddress) throw new IndexerPolicyError("Private indexer addresses require an explicit local-connector allowlist.");

  return url;
}

export class IndexerPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IndexerPolicyError";
  }
}
