import { youtubeVideoId } from "../network/youtube.ts";

const DRIVE_ID = /^[A-Za-z0-9_-]{10,200}$/;

/**
 * A picture for a personal video, built only from the ID in its YouTube or
 * Google Drive source link. Other sources have none.
 */
export function thumbnailFor(sourceUrl: string | null | undefined): string | null {
  let url: URL;
  try { url = new URL(sourceUrl ?? ""); } catch { return null; }
  if (url.protocol !== "https:") return null;
  const youtube = youtubeVideoId(url);
  if (youtube) return `https://i.ytimg.com/vi/${youtube}/hqdefault.jpg`;
  const drive = driveId(url);
  return drive ? `https://drive.google.com/thumbnail?id=${drive}&sz=w640` : null;
}

function driveId(url: URL): string | null {
  if (url.hostname !== "drive.google.com") return null;
  const id = /^\/file\/d\/([^/]+)/.exec(url.pathname)?.[1] ?? (["/open", "/uc"].includes(url.pathname) ? url.searchParams.get("id") : null);
  return id && DRIVE_ID.test(id) ? id : null;
}
