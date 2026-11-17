import type { PlaybackContext } from "../playback-history";

/** Where a My Content video returns on close: only My Content pages, never an outside address. */
export function myContentReturnHref(value: string | null | undefined): string | null {
  return typeof value === "string" && /^\/my-content(?:\/all|\/collections\/[0-9a-f-]{36})?$/.test(value) ? value : null;
}

/** A My Content watch link that remembers the page it was opened from. */
export function myContentWatchHref(href: string, from: string, startOver = false): string {
  const query = new URLSearchParams();
  if (startOver) query.set("resume", "0");
  if (myContentReturnHref(from)) query.set("from", from);
  const search = query.toString();
  return search ? `${href}?${search}` : href;
}

export type WatchPlaybackProps = {
  torrentId?: string; webId?: string; fileId?: string; assetId?: string; title?: string; canonicalItemId?: string | null; sourceId?: string | null;
  sourceHref?: string; fallbackHlsHref?: string; preferCompatibleDelivery?: boolean;
  resumeFromStart?: boolean; context: PlaybackContext | null;
  torboxDirectStreamingEnabled?: boolean;
  resumeSource?: boolean; resumePositionSeconds?: number | null;
  /** Explicit same-file attempt; browser acceptance is checked during playback. */
  manualPlayback?: boolean;
  /** My Content: the page to return to on close. */
  returnHref?: string | null;
};

/** Only local Novi watch routes can be resolved; never fetch a caller-supplied URL. */
export function parsePlaybackTarget(href: string): WatchPlaybackProps {
  if (!href.startsWith("/watch/") || href.includes("\\")) throw new Error("Invalid playback address.");
  const url = new URL(href, "https://novi.invalid");
  const torbox = /^\/watch\/(\d+)\/(\d+)$/.exec(url.pathname);
  const local = /^\/watch\/local\/([a-f0-9-]{36})$/i.exec(url.pathname);
  const web = /^\/watch\/web\/(\d{1,15})\/(\d{1,15})$/.exec(url.pathname);
  if (!torbox && !local && !web) throw new Error("Invalid playback address.");
  const query = url.searchParams;
  // Personal videos have no catalog title, so caller-supplied TVDB context is ignored.
  if (web) return { webId: web[1], fileId: web[2], context: null, resumeSource: false, resumePositionSeconds: null, resumeFromStart: query.get("resume") === "0", preferCompatibleDelivery: false };
  const integer = (key: string, minimum: number) => { const raw = query.get(key); const value = Number(raw); return raw !== null && Number.isSafeInteger(value) && value >= minimum ? value : null; };
  const tvdbId = integer("tvdbId", 1); const mediaType = query.get("mediaType"); const name = query.get("name");
  const rawPosition = query.get("resumePosition"); const position = rawPosition === null ? null : Number(rawPosition);
  const resumePositionSeconds = position !== null && Number.isFinite(position) && position >= 0 && position <= 604800 ? position : null;
  const imdbId = query.get("imdbId"); let imageUrl: string | null = null;
  try { const image = new URL(query.get("imageUrl") || ""); if (image.protocol === "https:") imageUrl = image.toString(); } catch { /* Optional image. */ }
  const context: PlaybackContext | null = tvdbId && (mediaType === "movie" || mediaType === "series") && name ? {
    ...(query.get("isAnime") === "1" ? { isAnime: true } : {}), ...(integer("absoluteEpisode", 0) !== null ? { absoluteEpisode: integer("absoluteEpisode", 0) } : {}), tvdbId, mediaType, name: name.slice(0, 240), year: query.get("year"), imdbId: imdbId && /^tt\d{7,10}$/.test(imdbId) ? imdbId : null,
    seasonNumber: integer("season", 0), episodeNumber: integer("episode", 0), episodeTvdbId: integer("episodeTvdbId", 1), episodeName: query.get("episodeName")?.slice(0, 240) || null, imageUrl,
  } : null;
  return { ...(torbox ? { torrentId: torbox[1], fileId: torbox[2], ...(query.get("manual") === "1" ? { manualPlayback: true } : {}) } : { assetId: local![1] }), context, resumeSource:query.get("resumeSource") === "1", resumePositionSeconds, resumeFromStart: query.get("resume") === "0", preferCompatibleDelivery: query.get("delivery") === "hls" };
}

export function standaloneCloseAction(backHref: string, referrer: string, origin: string): "back" | "replace" {
  try { const previous = new URL(referrer); const target = new URL(backHref, origin); return previous.origin === origin && previous.pathname === target.pathname ? "back" : "replace"; }
  catch { return "replace"; }
}
