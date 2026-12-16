const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

/** The ID of a single video on an accepted YouTube host. */
export function youtubeVideoId(url: URL): string | null {
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;

  let id: string | null = null;
  if (url.hostname === "youtu.be") id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? null;
  else if (YOUTUBE_HOSTS.has(url.hostname)) {
    if (url.pathname === "/watch") {
      const ids = url.searchParams.getAll("v");
      if (ids.length === 1) id = ids[0];
    } else id = /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? null;
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

/** Rebuild the link so tracker, playlist and redirect parameters never reach TorBox. */
export function canonicalYoutubeUrl(link: string): string | null {
  if (link.length > 4096) return null;
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  const id = youtubeVideoId(url);
  return id ? `https://www.youtube.com/watch?v=${id}` : null;
}
