/**
 * Live scrubbing for the seek bar: while a finger or mouse drags the slider the
 * video pauses and follows the drag with cheap keyframe seeks, paced by the
 * stream (a new preview seek waits for the previous one to land, and at least
 * `intervalMs`). Releasing performs one exact seek and resumes playback if it
 * was playing. Keyboard and click seeks never start a scrub.
 */
export type ScrubMedia = Pick<HTMLMediaElement, "currentTime" | "paused" | "seeking" | "pause" | "play" | "addEventListener" | "removeEventListener"> & { fastSeek?: (time: number) => void };

export interface ScrubOptions {
  /** Exact seek used on release; returns whether the stream accepted it. */
  commit: (time: number) => boolean;
  intervalMs?: number;
  now?: () => number;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (handle: unknown) => void;
}

export function createScrubber(options: ScrubOptions) {
  const interval = options.intervalMs ?? 200;
  const now = options.now ?? (() => Date.now());
  const schedule = options.schedule ?? ((callback, delay) => setTimeout(callback, delay));
  const cancel = options.cancel ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let media: ScrubMedia | null = null, resume = false, origin = 0, target: number | null = null, issued: number | null = null;
  let lastIssue = -Infinity, timer: unknown = null;

  function clearTimer() { if (timer !== null) { cancel(timer); timer = null; } }
  function preview() {
    clearTimer();
    if (!media || target === null || target === issued) return;
    if (media.seeking) return; // `seeked` continues with the latest target.
    const wait = lastIssue + interval - now();
    if (wait > 0) { timer = schedule(preview, wait); return; }
    issued = target; lastIssue = now();
    try { if (typeof media.fastSeek === "function") media.fastSeek(target); else media.currentTime = target; } catch { /* The release seek reports failures. */ }
  }
  const seeked = () => preview();

  return {
    get active() { return media !== null; },
    /** The drag position while scrubbing, for the slider and time label. */
    get position() { return media ? target : null; },
    begin(element: ScrubMedia, from: number) {
      if (media) return;
      media = element; resume = !element.paused; origin = from; target = from; issued = from; lastIssue = -Infinity;
      element.addEventListener("seeked", seeked);
      if (resume) element.pause();
    },
    move(time: number) {
      if (!media || !Number.isFinite(time)) return;
      target = time;
      preview();
    },
    /** Ends the drag. Returns false when the exact seek was rejected. */
    end() {
      if (!media) return true;
      const element = media, final = target, wasPlaying = resume;
      clearTimer(); element.removeEventListener("seeked", seeked);
      media = null; target = issued = null;
      // A press with no movement leaves playback exactly where it was.
      const accepted = final === null || final === origin ? true : options.commit(final);
      if (wasPlaying) void element.play()?.catch?.(() => undefined);
      return accepted;
    },
  };
}
