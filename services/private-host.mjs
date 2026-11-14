// Plain JS so the Node media worker and the TypeScript app share one rule.

/** Literal/local host classification; this does not resolve or pin DNS. */
export function isPrivateDestinationHost(hostname) {
  const host = String(hostname).toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (["localhost", "::", "::1", "metadata.google.internal"].includes(host)
    || [".local", ".localhost", ".internal", ".lan", ".home"].some(suffix => host.endsWith(suffix))
    || !host.includes(".") && !host.includes(":")) return true;
  if (host.includes(":")) return /^(?:f[cd]|fe[89abcdef]|ff|::ffff:)/i.test(host);
  if (/^(?:0|10|127|169\.254|192\.168)\./.test(host) || /^172\.(?:1[6-9]|2\d|3[01])\./.test(host)
    || /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) || /^198\.(?:18|19)\./.test(host)) return true;
  return /^\d+\./.test(host) && Number(host.split(".")[0]) >= 224;
}
