export function publicRequestOrigin(request: Request) {
  return headerOrigin(request, "x-forwarded-host") || headerOrigin(request, "host") || httpOrigin(process.env.NOVI_PUBLIC_URL) || new URL(request.url).origin;
}

/** Origin named by a host header, using the forwarded protocol when a proxy supplies one. */
function headerOrigin(request: Request, header: "x-forwarded-host" | "host") {
  const host = firstHeaderValue(request.headers.get(header));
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
