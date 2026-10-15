/** A growing native HLS playlist may report Infinity or only its prepared portion. */
export function playbackTimeline(media: Pick<HTMLMediaElement, "currentTime" | "duration">, sourceDuration?: number | null) {
  const duration = positive(sourceDuration) || positive(media.duration);
  const position = Number.isFinite(media.currentTime) ? Math.max(0, media.currentTime) : 0;
  return { duration, position, sliderPosition: Math.min(position, duration) };
}

/** All seek controls use the full source runtime, including native HLS on iOS. */
export function seekPlayback(media: Pick<HTMLMediaElement, "currentTime" | "duration">, requested: number, sourceDuration?: number | null) {
  if (!Number.isFinite(requested)) return false;
  const { duration } = playbackTimeline(media, sourceDuration);
  const target = Math.max(0, Math.min(duration || Number.MAX_SAFE_INTEGER, requested));
  try { media.currentTime = target; return true; } catch { return false; }
}

/** Events are primary; sampling also covers native playback with delayed UI events. */
export function observePlaybackTimeline(media: HTMLMediaElement, update: () => void) {
  const events = ["timeupdate", "durationchange", "loadedmetadata", "playing", "seeking", "seeked", "emptied"];
  for (const event of events) media.addEventListener(event, update);
  const timer = setInterval(update, 500);
  update();
  return () => {
    clearInterval(timer);
    for (const event of events) media.removeEventListener(event, update);
  };
}

function positive(value?: number | null) { return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0; }
