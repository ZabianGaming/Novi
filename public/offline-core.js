export const PROFILE_KEY = "novi:offline:profile:v2";
import {resumeAllowed} from "./resume-core.js";
// Keep these static-shell rules aligned with modules/playback/progress-policy.ts.
export const PLAYBACK_STARTED_SECONDS = 60;
export const PLAYBACK_WATCHED_FRACTION = .9;
export function trackablePlayback(item) { return item?.completed === true || Number.isFinite(item?.positionSeconds) && item.positionSeconds >= PLAYBACK_STARTED_SECONDS; }
export function completedPlayback(position, duration, ended = false) { return Boolean(ended || duration > 0 && position / duration >= PLAYBACK_WATCHED_FRACTION); }
const key = (owner, type) => `novi:offline:${owner}:${type}:v2`;
export function load(owner, type) { if (type === "pending") return pendingSnapshot(owner).items; try { const value = JSON.parse(localStorage.getItem(key(owner, type)) || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; } catch { return {}; } }
export function store(owner, type, value) { localStorage.setItem(key(owner, type), JSON.stringify(value)); }
// Immutable entries prevent sync cleanup in one tab from removing another tab's
// newer write. Only the exact entry keys captured before a successful sync are removed.
export function queueProgress(owner, record) {
  if (!trackablePlayback(record)||!resumeAllowed(owner,record)) return;
  const prefix = `${key(owner, "outbox")}:`;
  localStorage.setItem(`${prefix}${crypto.randomUUID()}`, JSON.stringify(record));
  // Compact older immutable entries for this title while retaining concurrent,
  // newer writes. Set first so an interrupted cleanup cannot lose the new save.
  const oldKeys = [];
  for (let index = 0; index < localStorage.length; index++) {
    const storageKey = localStorage.key(index); if (!storageKey?.startsWith(prefix)) continue;
    try { const item = JSON.parse(localStorage.getItem(storageKey)); if (item?.key === record.key && Date.parse(item.watchedAt) < Date.parse(record.watchedAt)) oldKeys.push(storageKey); } catch { /* Ignore damaged entries. */ }
  }
  for (const storageKey of oldKeys) localStorage.removeItem(storageKey);
}
export function pendingSnapshot(owner) {
  const prefix = `${key(owner, "outbox")}:`; const items = {}; const storageKeys = [];
  for (let index = 0; index < localStorage.length; index++) {
    const storageKey = localStorage.key(index); if (!storageKey?.startsWith(prefix)) continue;
    try {
      const item = JSON.parse(localStorage.getItem(storageKey));
      if (validContext(item) && item.key === contextKey(item) && Number.isFinite(Date.parse(item.watchedAt))) {
        storageKeys.push(storageKey);
        if (trackablePlayback(item) && resumeAllowed(owner,item) && (!items[item.key] || Date.parse(item.watchedAt) >= Date.parse(items[item.key].watchedAt))) items[item.key] = item;
      }
    } catch { /* Leave unreadable entries untouched. */ }
  }
  return { items, storageKeys };
}
export function acknowledgeProgress(snapshot) { for (const storageKey of snapshot.storageKeys) localStorage.removeItem(storageKey); }
export function resumePosition(local, known) {
  const valid = (item) => item && Number.isFinite(Date.parse(item.watchedAt)) && trackablePlayback(item);
  const candidates = [local, known].filter(valid).sort((a, b) => Date.parse(b.watchedAt) - Date.parse(a.watchedAt));
  return candidates[0] && !candidates[0].completed ? candidates[0].positionSeconds : 0;
}
export function normalizeFilename(value) { return String(value || "").normalize("NFKC").toLowerCase().replace(/\.(mp4|m4v|mov|mkv|webm)$/i, "").replace(/\s*\(\d+\)$/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }
export function contextKey(item) { return item.mediaType === "movie" ? `movie:${item.tvdbId}` : `series:${item.tvdbId}:s${item.seasonNumber}:e${item.episodeNumber}`; }
export function validContext(item) { return item && Number.isSafeInteger(item.tvdbId) && item.tvdbId > 0 && typeof item.name === "string" && item.name.trim() && (item.mediaType === "movie" || (item.mediaType === "series" && Number.isSafeInteger(item.seasonNumber) && item.seasonNumber >= 0 && Number.isSafeInteger(item.episodeNumber) && item.episodeNumber > 0)); }
export function downloadContexts(downloads) {
  return (Array.isArray(downloads) ? downloads : []).flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const title = row.title; const target = row.target;
    if (!title || !target) return [];
    const context = { ...title, seasonNumber: target.seasonNumber ?? null, episodeNumber: target.episodeNumber ?? null, episodeTvdbId: target.episodeTvdbId ?? null, episodeName: target.episodeName ?? null, fileName: row.fileName || null };
    return validContext(context) ? [context] : [];
  });
}
export function matchFile(name, contexts) {
  const normalized = normalizeFilename(name);
  const exact = contexts.filter((item) => item.fileName && normalizeFilename(item.fileName) === normalized);
  const matches = exact.length ? exact : contexts.filter((item) => {
    const title = normalizeFilename(item.name);
    if (!(normalized === title || normalized.startsWith(`${title} `))) return false;
    if (item.mediaType === "movie") return !/\bs\d+\s*e\d+\b/i.test(normalized);
    const scope = /\bs0*(\d+)\s*e0*(\d+)\b/i.exec(normalized);
    return scope && Number(scope[1]) === item.seasonNumber && Number(scope[2]) === item.episodeNumber;
  });
  return [...new Map(matches.map((item) => [contextKey(item), item])).values()];
}
export function progressRecord(context, position, duration, ended, now = new Date().toISOString()) {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const safePosition = Number.isFinite(position) ? Math.max(0, Math.min(position, safeDuration || position)) : 0;
  const parameters = new URLSearchParams({ tvdbId: String(context.tvdbId), mediaType: context.mediaType, name: context.name });
  if (context.year) parameters.set("year", context.year);
  if (context.imdbId) parameters.set("imdbId", context.imdbId);
  if (context.mediaType === "series") { parameters.set("season", String(context.seasonNumber)); parameters.set("episode", String(context.episodeNumber)); }
  if (context.episodeTvdbId) parameters.set("episodeTvdbId", String(context.episodeTvdbId));
  if (context.episodeName) parameters.set("episodeName", context.episodeName);
  return { key: contextKey(context), tvdbId: context.tvdbId, mediaType: context.mediaType, name: context.name,
    year: context.year || null, imdbId: context.imdbId || null, seasonNumber: context.seasonNumber ?? null,
    episodeNumber: context.episodeNumber ?? null, episodeTvdbId: context.episodeTvdbId || null,
    episodeName: context.episodeName || null, imageUrl: context.imageUrl?.startsWith("https://") ? context.imageUrl : null, playbackHref: `/title/${context.mediaType}/${context.tvdbId}?${parameters}`,
    positionSeconds: safePosition, durationSeconds: safeDuration, completed: completedPlayback(safePosition, safeDuration, ended), watchedAt: now,...(context.resumeGeneration!==undefined?{resumeGeneration:context.resumeGeneration}:{}) };
}
export function choosePending(pending, remote) {
  const server = new Map(remote.map((item) => [item.key, item]));
  return Object.values(pending).filter((item) => validContext(item) && item.key === contextKey(item) && Number.isFinite(Date.parse(item.watchedAt)) && (!server.has(item.key) || Date.parse(item.watchedAt) > Date.parse(server.get(item.key).watchedAt)));
}
