import type { PlaybackHistoryItem } from "../playback-history";
import { resumablePlayback } from "../../modules/playback/progress-policy.ts";

export function preferredSeason(numbers: number[], requested: number | null, tvdbId: number, history: PlaybackHistoryItem[] = []) {
  if (requested !== null && numbers.includes(requested)) return requested;
  const recent = history.filter((item) => item.mediaType === "series" && item.tvdbId === tvdbId && resumablePlayback(item) && numbers.includes(item.seasonNumber!))
    .sort((left, right) => Date.parse(right.watchedAt) - Date.parse(left.watchedAt))[0];
  return recent?.seasonNumber ?? [...numbers].filter((number) => number > 0).sort((a, b) => a - b)[0] ?? numbers[0] ?? null;
}
