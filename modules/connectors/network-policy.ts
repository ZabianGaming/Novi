const blockedIpv4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./];

export function assertSafeConnectorUrl(value: string, allowPrivateAddress: boolean, name: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new ConnectorPolicyError(`${name} URL is invalid.`); }
  if (url.protocol !== "https:" && !(allowPrivateAddress && url.protocol === "http:")) {
    throw new ConnectorPolicyError(`${name} must use HTTPS unless its private address is explicitly allowed.`);
  }
  if (url.username || url.password) throw new ConnectorPolicyError(`${name} credentials must not be embedded in its URL.`);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isPrivate = host === "localhost" || host === "::1" || host.endsWith(".local") || blockedIpv4.some((pattern) => pattern.test(host));
  if (isPrivate && !allowPrivateAddress) throw new ConnectorPolicyError(`${name} private addresses require explicit administrator approval.`);
  return url;
}

export class ConnectorPolicyError extends Error {
  constructor(message: string) { super(message); this.name = "ConnectorPolicyError"; }
}
