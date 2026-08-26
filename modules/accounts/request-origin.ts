export function validEnrollmentOrigin(value: unknown, request: Request) {
  const candidate = httpOrigin(value);
  if (!candidate) return null;
  return trustedRequestOrigins(request).has(candidate) ? candidate : null;
}

export function publicRequestOrigin(request: Request) {
  return forwardedOrigin(request) || hostOrigin(request) || httpOrigin(process.env.NOVI_PUBLIC_URL) || new URL(request.url).origin;
}

function trustedRequestOrigins(request: Request) {
  const origins = new Set<string>([new URL(request.url).origin]);
  const configured = httpOrigin(process.env.NOVI_PUBLIC_URL);
  const forwarded = forwardedOrigin(request);
  const host = hostOrigin(request);
  if (configured) origins.add(configured);
  if (forwarded) origins.add(forwarded);
  if (host) origins.add(host);
  return origins;
}

function forwardedOrigin(request: Request) {
  const host = firstHeaderValue(request.headers.get("x-forwarded-host"));
  if (!host) return null;
  const protocol = firstHeaderValue(request.headers.get("x-forwarded-proto")) || new URL(request.url).protocol.slice(0, -1);
  return httpOrigin(`${protocol}://${host}`);
}

function hostOrigin(request: Request) {
  const host = firstHeaderValue(request.headers.get("host"));
  if (!host) return null;
  const protocol = firstHeaderValue(request.headers.get("x-forwarded-proto")) || new URL(request.url).protocol.slice(0, -1);
  return httpOrigin(`${protocol}://${host}`);
}

function firstHeaderValue(value: string | null) { return value?.split(",")[0]?.trim() || null; }

function httpOrigin(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch { return null; }
}
