export interface CreditsMarker {
  startSeconds: number;
  durationSeconds: number;
}

const MIN_FINAL_CREDITS_SECONDS = 5;

function validCredits(marker: CreditsMarker) {
  return Number.isFinite(marker.startSeconds) && Number.isFinite(marker.durationSeconds) &&
    marker.startSeconds > marker.durationSeconds / 2 && marker.startSeconds + MIN_FINAL_CREDITS_SECONDS < marker.durationSeconds;
}

export function reviewedCredits(config: string | undefined, itemId: string, sourceId: string, timeline: "original" | "torbox-provider"): CreditsMarker | undefined {
  if (!config) return;
  try {
    const entries = JSON.parse(config);
    if (!Array.isArray(entries)) return;
    const matches = entries.filter(entry => entry?.itemId === itemId && entry?.sourceId === sourceId && (entry.timeline ?? "original") === timeline);
    if (matches.length !== 1) return;
    const { startSeconds, durationSeconds } = matches[0];
    const marker = { startSeconds, durationSeconds };
    return validCredits(marker) ? marker : undefined;
  } catch { /* Optional markers cannot prevent playback. */ }
}

/** A generic credits chapter may be followed by another scene. Require an explicit final label. */
export function finalCreditsFromChapters(probe: { duration: number | null; chapters?: { title: string | null; start: number; end: number }[] }): CreditsMarker | undefined {
  if (!probe.duration || !probe.chapters?.length) return;
  const [chapter] = [...probe.chapters].sort((a, b) => b.start - a.start);
  if (!/^final credits$/i.test(chapter.title?.trim() ?? "") || !Number.isFinite(chapter.end) || Math.abs(chapter.end - probe.duration) > 1 ||
    probe.duration - chapter.start > 600 || probe.chapters.some(other => other !== chapter && other.end > chapter.start)) return;
  const marker = { startSeconds: chapter.start, durationSeconds: probe.duration };
  return validCredits(marker) ? marker : undefined;
}
