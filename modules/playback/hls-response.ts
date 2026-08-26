export async function hlsArtifactResponse(upstream: Response, fileName: string, deliveryMode: string) {
  const playlist = fileName.endsWith(".m3u8");
  const headers = new Headers({
    "content-type": upstream.headers.get("content-type") || (playlist ? "application/vnd.apple.mpegurl" : "video/mp2t"),
    "cache-control": playlist ? "private, no-cache" : "private, max-age=86400",
    "x-content-type-options": "nosniff",
    "x-novi-delivery-mode": deliveryMode,
  });
  if (playlist) {
    const original = await upstream.text();
    const manifest = original.includes("#EXT-X-START:") ? original : original.replace(/^#EXTM3U\r?\n/, "#EXTM3U\n#EXT-X-START:TIME-OFFSET=0,PRECISE=YES\n");
    headers.set("content-length", String(new TextEncoder().encode(manifest).byteLength));
    return new Response(manifest, { status: upstream.status, headers });
  }
  const length = upstream.headers.get("content-length"); if (length) headers.set("content-length", length);
  return new Response(upstream.body, { status: upstream.status, headers });
}

/** Keep session credentials on every relative playlist reference. Query strings
 * on a parent manifest are not inherited by HLS child requests. */
export async function authenticatedSessionHlsResponse(upstream: Response, token: string) {
  if (!upstream.ok || !/mpegurl/i.test(upstream.headers.get("content-type") || "")) return upstream;
  const original = await upstream.text(); const query = `token=${encodeURIComponent(token)}`;
  const manifest = original.split(/\r?\n/).map((line) => {
    if (!line || line.startsWith("#") && !line.includes("URI=\"")) return line;
    if (line.startsWith("#")) return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => `URI="${authenticatedUri(uri, query)}"`);
    return authenticatedUri(line, query);
  }).join("\n");
  const headers = new Headers(upstream.headers); headers.set("cache-control", "private, no-cache"); headers.set("content-length", String(new TextEncoder().encode(manifest).byteLength));
  return new Response(manifest, { status: upstream.status, headers });
}

function authenticatedUri(value: string, query: string) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) throw new Error("External HLS references are not permitted.");
  return `${value}${value.includes("?") ? "&" : "?"}${query}`;
}
