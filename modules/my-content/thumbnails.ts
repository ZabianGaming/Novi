const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/;

/**
 * A picture for a personal video, built only from the ID in its YouTube or
 * Google Drive source link. Other sources have none.
 */
export function thumbnailFor(sourceUrl: string | null | undefined): string | null {
  let url: URL;
  try { url = new URL(sourceUrl ?? ""); } catch { return null; }
  if (url.protocol !== "https:") return null;
  const youtube = youtubeId(url);
  if (youtube) return `https://i.ytimg.com/vi/${youtube}/hqdefault.jpg`;
  const drive = driveId(url);
  return drive ? `https://drive.google.com/thumbnail?id=${drive}&sz=w640` : null;
}

function youtubeId(url: URL): string | null {
  let id: string | null = null;
  if (url.hostname === "youtu.be") id = url.pathname.slice(1).split("/")[0] ?? null;
  else if (YOUTUBE_HOSTS.has(url.hostname)) {
    id = url.pathname === "/watch" ? url.searchParams.get("v") : /^\/(?:shorts|live|embed)\/([^/]+)/.exec(url.pathname)?.[1] ?? null;
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

function driveId(url: URL): string | null {
  if (url.hostname !== "drive.google.com") return null;
  const id = /^\/file\/d\/([^/]+)/.exec(url.pathname)?.[1] ?? (["/open", "/uc"].includes(url.pathname) ? url.searchParams.get("id") : null);
  return id && DRIVE_ID.test(id) ? id : null;
}
