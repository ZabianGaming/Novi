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
