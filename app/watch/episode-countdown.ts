/** Listen only while a countdown is offered. A deliberate input disarms automatic advance. */
export function runEpisodeCountdown(media: HTMLVideoElement, page: Document, remaining: number, update: (remaining: number) => void, cancel: () => void, advance: () => void, clock = () => performance.now()) {
  let cancelled = false;
  const disarm = () => {
    if (cancelled) return;
    cancelled = true;
    cancel();
  };
  if (page.hidden) { queueMicrotask(disarm); return; }
  const visibility = () => { if (page.hidden) disarm(); };
  let last = clock();
  const timer = setInterval(() => {
    const now = clock();
    if (!cancelled && !page.hidden && !media.error && !media.seeking && (media.ended || !media.paused && media.readyState >= 3)) {
      remaining = Math.max(0, remaining - Math.max(0, Math.min(250, now - last)));
      update(remaining);
      if (!remaining) { disarm(); advance(); }
    }
    last = now;
  }, 100);
  page.addEventListener("pointerdown", disarm, true);
  page.addEventListener("keydown", disarm, true);
  page.addEventListener("visibilitychange", visibility);
  media.addEventListener("seeking", disarm);
  return () => {
    clearInterval(timer);
    page.removeEventListener("pointerdown", disarm, true);
    page.removeEventListener("keydown", disarm, true);
    page.removeEventListener("visibilitychange", visibility);
    media.removeEventListener("seeking", disarm);
  };
}
