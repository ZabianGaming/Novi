/**
 * Map a compatible-delivery playlist to the session that produced it, so the
 * player can release the encoder the moment a viewer stops watching instead of
 * leaving it transcoding ahead in the background.
 */
export function playbackStopHref(playlistHref: string | null | undefined) {
  if (!playlistHref) return null;
  const match = /^(\/api\/v1\/playback\/(?:torbox\/\d+\/\d+|assets\/[a-f0-9-]{36}))\/hls\/index\.m3u8$/i.exec(playlistHref);
  return match ? match[1] : null;
}
