/**
 * Novi draws subtitle text in its own layer above the video instead of relying
 * on the browser's native cue rendering. Chromium stops painting native cues
 * for a fullscreen video once nothing else is visible over it (for example when
 * the player overlay fades out), so native rendering is kept only for the
 * browser-owned video fullscreen (iOS), where page content cannot be shown.
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", lrm: "", rlm: "" };

/** Plain text for one WebVTT cue: markup tags removed, entities decoded. */
export function cueText(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
      if (name[0] === "#") {
        const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      return ENTITIES[name.toLowerCase()] ?? match;
    })
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

/** Visible caption text for the cues currently active on a track. */
export function activeCueText(cues: ArrayLike<{ text?: string }> | null | undefined): string {
  if (!cues) return "";
  const lines: string[] = [];
  for (let index = 0; index < cues.length; index++) {
    const text = cueText(cues[index]?.text ?? "");
    if (text) lines.push(text);
  }
  return lines.join("\n");
}

type TimedCue = { startTime: number; endTime: number; text?: string };

/**
 * Caption text at a media time, read straight from the track's cues. Browsers
 * only refresh `activeCues` at their media-time update rate (up to ~250 ms, and
 * less often in fullscreen), so short cues can be skipped entirely; sampling
 * every frame shows each cue for its full duration.
 */
export function cueTextAt(cues: ArrayLike<TimedCue> | null | undefined, time: number): string {
  if (!cues || !Number.isFinite(time)) return "";
  const active: TimedCue[] = [];
  for (let index = 0; index < cues.length; index++) {
    const cue = cues[index];
    if (cue && cue.startTime <= time && time < cue.endTime) active.push(cue);
  }
  return activeCueText(active);
}

/** Track mode: Novi renders captions ("hidden" keeps cues active) unless the browser owns fullscreen video. */
export function captionTrackMode(enabled: boolean, nativeVideoFullscreen: boolean): TextTrackMode {
  if (!enabled) return "disabled";
  return nativeVideoFullscreen ? "showing" : "hidden";
}
