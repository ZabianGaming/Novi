import { matchesAbsoluteEpisode } from "./anime.ts";

export interface PackFile { id: number; name: string; size: number | null; streamable: boolean }
export interface EpisodeNumberMap { episodeNumber: number; absoluteNumber: number }

/**
 * Read the episode number out of a release file name, but only when the file
 * belongs to the season being imported. Returning null for anything
 * unparseable is what removes samples, extras, and stray files without a
 * separate blocklist to maintain.
 */
export function episodeNumberOf(name: string, season: number, absoluteMap: EpisodeNumberMap[] = []): number | null {
  const patterns = [
    new RegExp(`(?:^|[^a-z0-9])s0*${season}[ ._-]*e(\\d{1,3})`, "i"),
    new RegExp(`(?:^|[^0-9])0*${season}x(\\d{1,3})(?:[^0-9]|$)`, "i"),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(name);
    if (match) { const episode = Number(match[1]); if (Number.isSafeInteger(episode) && episode >= 0) return episode; }
  }
  const absolute = absoluteMap.find((episode) => matchesAbsoluteEpisode(name, episode.absoluteNumber));
  if (absolute) return absolute.episodeNumber;
  return null;
}

/** One streamable file per episode of the requested season, largest wins, ascending. */
export function selectSeasonFiles(files: PackFile[], season: number, absoluteMap: EpisodeNumberMap[] = []) {
  const best = new Map<number, PackFile>();
  for (const file of files) {
    if (!file.streamable) continue;
    const episodeNumber = episodeNumberOf(file.name, season, absoluteMap);
    if (episodeNumber === null) continue;
    const current = best.get(episodeNumber);
    if (!current || (file.size ?? 0) > (current.size ?? 0)) best.set(episodeNumber, file);
  }
  return [...best.entries()].sort((left, right) => left[0] - right[0]).map(([episodeNumber, file]) => ({ episodeNumber, file }));
}
