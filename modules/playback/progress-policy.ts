/** Plex's default played threshold; short previews do not become viewing history. */
export const PLAYBACK_STARTED_SECONDS = 60;
export const PLAYBACK_WATCHED_FRACTION = 0.9;

export function trackablePlayback(item: { completed?: unknown; positionSeconds?: unknown; explicitCheckpoint?: boolean }) {
  return item.completed === true || typeof item.positionSeconds === "number" && Number.isFinite(item.positionSeconds) &&
    (item.positionSeconds >= PLAYBACK_STARTED_SECONDS || item.explicitCheckpoint === true && item.positionSeconds > 0);
}

export function completedPlayback(position: number, duration: number, ended = false, inferCompletion = true) {
  return ended || inferCompletion && duration > 0 && position / duration >= PLAYBACK_WATCHED_FRACTION;
}

export function resumablePlayback(item: { completed: boolean; positionSeconds: number; durationSeconds: number; playbackHref?: string | null; explicitCheckpoint?: boolean } | undefined) {
  return Boolean(item && !item.completed && item.playbackHref && trackablePlayback(item) && (!item.durationSeconds || item.positionSeconds < item.durationSeconds));
}
