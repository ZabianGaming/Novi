/**
 * Shared by the single-item and bulk progress routes. Keeping the validator,
 * the statement, and the binding order in one place is what stops the two
 * routes drifting apart into subtly different column meanings.
 */
export const PROGRESS_KEY = /^(?:movie:\d+|series:\d+:s\d+:e\d+)$/;

/**
 * The one TypeScript rule for progress keys. The service-worker bundles cannot
 * import TypeScript, so `public/offline-core.js` (contextKey),
 * `public/resume-core.js` (mediaKey) and `public/viewing-history-core.js`
 * mirror it; update them together.
 */
export function progressKey(mediaType: "series" | "movie", tvdbId: number, seasonNumber?: number | null, episodeNumber?: number | null) {
  return mediaType === "series" && Number.isInteger(seasonNumber) && Number.isInteger(episodeNumber)
    ? `series:${tvdbId}:s${seasonNumber}:e${episodeNumber}`
    : `${mediaType}:${tvdbId}`;
}
export const PROGRESS_UPSERT_SQL = "INSERT INTO playback_progress (user_id, progress_key, tvdb_id, media_type, name, year, imdb_id, season_number, episode_number, episode_tvdb_id, episode_name, image_url, playback_href, position_seconds, duration_seconds, completed, watched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, progress_key) DO UPDATE SET name = excluded.name, year = excluded.year, imdb_id = excluded.imdb_id, episode_tvdb_id = excluded.episode_tvdb_id, episode_name = excluded.episode_name, image_url = excluded.image_url, playback_href = excluded.playback_href, position_seconds = excluded.position_seconds, duration_seconds = excluded.duration_seconds, completed = excluded.completed, watched_at = excluded.watched_at WHERE excluded.watched_at >= playback_progress.watched_at";

export type ProgressRecord = NonNullable<ReturnType<typeof validProgress>>;

/** Bind one validated record in the exact column order PROGRESS_UPSERT_SQL declares. */
export function progressBindings(userId: string, item: ProgressRecord) {
  return [userId, item.key, item.tvdbId, item.mediaType, item.name, item.year, item.imdbId, item.seasonNumber, item.episodeNumber, item.episodeTvdbId, item.episodeName, item.imageUrl, item.playbackHref, item.positionSeconds, item.durationSeconds, item.completed ? 1 : 0, item.watchedAt];
}

export function validProgress(value: unknown) {
  if (!value || typeof value !== "object") return null; const item = value as Record<string, unknown>;
  const tvdbId = integer(item.tvdbId, 1); const mediaType = item.mediaType === "series" || item.mediaType === "movie" ? item.mediaType : null; const name = text(item.name, 240); const watchedAt = typeof item.watchedAt === "string" && Number.isFinite(Date.parse(item.watchedAt)) ? new Date(item.watchedAt).toISOString() : null;
  const key = text(item.key, 100); const expectedKey = mediaType && tvdbId ? progressKey(mediaType, tvdbId, integer(item.seasonNumber, 0), integer(item.episodeNumber, 0)) : null;
  const playbackHref = typeof item.playbackHref === "string" && item.playbackHref.startsWith("/") && !item.playbackHref.startsWith("//") && item.playbackHref.length <= 2000 ? item.playbackHref : null;
  const imageUrl = safeHttps(item.imageUrl); const positionSeconds = finite(item.positionSeconds); const durationSeconds = finite(item.durationSeconds);
  if (!key || key !== expectedKey || !name || !watchedAt || positionSeconds === null || durationSeconds === null) return null;
  if(item.resumeGeneration!==undefined&&(!Number.isSafeInteger(item.resumeGeneration)||Number(item.resumeGeneration)<0))return null;
  const explicitCheckpoint = item.explicitCheckpoint === true && Boolean(playbackHref) && positionSeconds > 0;
  return { key, tvdbId: tvdbId!, mediaType: mediaType!, name, year: text(item.year, 10), imdbId: typeof item.imdbId === "string" && /^tt\d{7,10}$/.test(item.imdbId) ? item.imdbId : null, seasonNumber: integer(item.seasonNumber, 0), episodeNumber: integer(item.episodeNumber, 0), episodeTvdbId: integer(item.episodeTvdbId, 1), episodeName: text(item.episodeName, 240), imageUrl, playbackHref, positionSeconds: Math.min(positionSeconds, durationSeconds || positionSeconds), durationSeconds, completed: item.completed === true, watchedAt,
    ...(explicitCheckpoint ? { explicitCheckpoint: true } : {}),
    ...(item.resumeGeneration !== undefined ? { resumeGeneration: Number(item.resumeGeneration) } : {}),
  };
}
function integer(value: unknown, minimum: number) { return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum ? value : null; }
function finite(value: unknown) { return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null; }
function text(value: unknown, maximum: number) { return typeof value === "string" && value.trim() ? value.trim().slice(0, maximum) : null; }
function safeHttps(value: unknown) { if (typeof value !== "string") return null; try { const url = new URL(value); return url.protocol === "https:" ? url.toString() : null; } catch { return null; } }
