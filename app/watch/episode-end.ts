export function inNextEpisodeWindow(position: number, duration: number) {
  return Number.isFinite(position) && Number.isFinite(duration) && duration > 0 && position >= Math.max(0, duration - 60);
}

/** An active offer may advance once, on the media element's ended event. */
export function armEpisodeEndAdvance(media: HTMLVideoElement, page: Document, cancel: () => void, advance: () => void) {
  let cancelled = false;
  const disarm = () => {
    if (cancelled) return;
    cancelled = true;
    cancel();
  };
  const visibility = () => { if (page.hidden) disarm(); };
  const ended = () => {
    if (cancelled || page.hidden || !media.ended || media.error || media.seeking) return;
    disarm();
    advance();
  };
  page.addEventListener("pointerdown", disarm, true);
  page.addEventListener("keydown", disarm, true);
  page.addEventListener("visibilitychange", visibility);
  media.addEventListener("seeking", disarm);
  media.addEventListener("ended", ended);
  // The successor may resolve just after the player finishes.
  if (page.hidden) queueMicrotask(disarm);
  else if (media.ended) queueMicrotask(ended);
  return () => {
    cancelled = true;
    page.removeEventListener("pointerdown", disarm, true);
    page.removeEventListener("keydown", disarm, true);
    page.removeEventListener("visibilitychange", visibility);
    media.removeEventListener("seeking", disarm);
    media.removeEventListener("ended", ended);
  };
}
