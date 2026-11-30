export interface IntroMarker {
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
}

const INTRO_LEAD_IN = 2;
const MAX_INTRO_CHAPTER_SECONDS = 120;

function validIntro(marker: IntroMarker | undefined): marker is IntroMarker {
  return Boolean(marker && Number.isFinite(marker.startSeconds) && Number.isFinite(marker.endSeconds) &&
    Number.isFinite(marker.durationSeconds) && marker.startSeconds >= 0 &&
    marker.endSeconds - marker.startSeconds > INTRO_LEAD_IN && marker.endSeconds <= marker.durationSeconds);
}

export function introMatchesTimeline(marker: IntroMarker | undefined, duration: number): marker is IntroMarker {
  return validIntro(marker) && Number.isFinite(duration) && Math.abs(duration - marker.durationSeconds) <= 1 && marker.endSeconds <= duration;
}

export function introSkipDecision(marker: IntroMarker | undefined, position: number, duration: number) {
  if (!marker) return "no-marker";
  if (!validIntro(marker)) return "invalid-marker";
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0) return "timeline-unavailable";
  if (!introMatchesTimeline(marker, duration)) return "duration-mismatch";
  const target = marker.endSeconds - INTRO_LEAD_IN;
  if (position < marker.startSeconds) return "before-intro";
  return position < target ? target : "after-intro";
}

export function introFromChapters(probe: { duration: number | null; chapters?: { title: string | null; start: number; end: number }[] }): IntroMarker | undefined {
  if (!probe.duration) return;
  const named = probe.chapters?.filter(chapter => /^(?:intro|introduction|opening theme|opening (?:titles|credits)|title sequence)$/i.test(chapter.title?.trim() ?? ""));
  if (named?.length !== 1) return;
  const [chapter] = named;
  if (chapter.end - chapter.start > MAX_INTRO_CHAPTER_SECONDS) return;
  const marker = { startSeconds: chapter.start, endSeconds: chapter.end, durationSeconds: probe.duration };
  return validIntro(marker) ? marker : undefined;
}

export function reviewedIntro(config: string | undefined, itemId: string, sourceId: string, timeline: "original" | "torbox-provider" = "original"): IntroMarker | undefined {
  if (!config) return;
  try {
    const entries = JSON.parse(config);
    if (!Array.isArray(entries)) return;
    const matches = entries.filter(entry => entry?.itemId === itemId && entry?.sourceId === sourceId && (entry.timeline ?? "original") === timeline);
    if (matches.length !== 1) return;
    const { startSeconds, endSeconds, durationSeconds } = matches[0];
    const marker = { startSeconds, endSeconds, durationSeconds };
    return validIntro(marker) ? marker : undefined;
  } catch { /* An invalid optional pilot configuration cannot prevent playback. */ }
}
