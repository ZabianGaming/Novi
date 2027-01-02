import { matchesAbsoluteEpisode } from "./anime.ts";

/** Compare episode numbers, never substring prefixes such as E12 inside E120. */
function episodeMarkers(value: string) {
  return [...value.matchAll(/(?:^|[^a-z0-9])(?:s(\d{1,3})[ ._-]*e(\d{1,4})|(\d{1,3})x(\d{1,4}))(?=$|[^a-z0-9])/gi)]
    .map(match => ({ season: Number(match[1] ?? match[3]), episode: Number(match[2] ?? match[4]) }));
}

/** Whether one file holds several episodes, as in "S01E01-E02", "S01E01E02", "S01E01-03" or "1x16 & 1x17". */
export function holdsSeveralEpisodes(value: string) {
  const basename = value.split(/[\\/]/).at(-1)!;
  if (new Set(episodeMarkers(basename).map(marker => `${marker.season}:${marker.episode}`)).size > 1) return true;
  const range = /(?:^|[^a-z0-9])s\d{1,3}[ ._-]*e(\d{1,4})(?:[ ._&+-]*e|-)(\d{1,4})(?![a-z0-9])/i.exec(basename);
  return Boolean(range) && Number(range![2]) > Number(range![1]) && Number(range![2]) - Number(range![1]) < 10;
}

export function hasEpisodeLabel(value: string) {
  return episodeMarkers(value).length > 0 || /(?:^|[^a-z0-9])(?:ep?|episode)[ ._-]*\d+|(?:^|\s|\])-[ ._-]*\d+|(?:^|[^a-z0-9])\d{4,7}(?=$|[^a-z0-9])/i.test(value);
}

export function completeSeriesTitle(value: string) {
  const marker = /(^|[^a-z0-9])(?:complete(?:[ ._-]+series)?|all[ ._-]+seasons|full[ ._-]+series)(?![a-z0-9])/i;
  return marker.test(value) ? value.replace(marker, "$1 ") : null;
}

/** Ranges describe candidate packs only; the requested file is checked separately. */
export function matchesSeasonPack(value: string, season: number) {
  if (episodeMarkers(value).length) return false;
  let matched = false;
  const remainder = value.replace(/[–—]/g, "-").replace(
    /(?:^|[^a-z0-9])(?:s|seasons?)[ ._-]*(\d{1,3})[ ._]*(?:-|to|through)[ ._]*(?:(?:s|seasons?)[ ._-]*)?(\d{1,3})(?=$|[^a-z0-9])/gi,
    (_match, start: string, end: string) => {
      if (Number(start) <= season && season <= Number(end)) matched = true;
      return " ";
    },
  );
  return matched || new RegExp(`(?:^|[^a-z0-9])(?:s|seasons?)[ ._-]*0*${season}(?=$|[^a-z0-9])`, "i").test(remainder);
}

/** The season and episode numbers a file is labelled with, by its own name before its folder's. */
function fileMarkers(value: string) {
  const basename = value.split(/[\\/]/).at(-1)!;
  const local = episodeMarkers(basename);
  return local.length ? local : hasEpisodeLabel(basename) ? [] : episodeMarkers(value);
}

/** Every episode the files are labelled with, as season * 10000 + episode. */
export function labelledEpisodes(files: ReadonlyArray<{ name: string }>) {
  return [...new Set(files.flatMap(file => fileMarkers(file.name).map(marker => marker.season * 10000 + marker.episode)))];
}

/**
 * Files by the episode they are labelled with (season * 10000 + episode), so a
 * large pack is read once rather than once per episode. Unlabelled files may
 * still match by name, so callers add those to every episode.
 */
export function filesByEpisode<T extends { name: string }>(files: readonly T[]) {
  const labelled = new Map<number, T[]>(), unlabelled: T[] = [];
  for (const file of files) {
    const keys = new Set(fileMarkers(file.name).map(marker => marker.season * 10000 + marker.episode));
    if (!keys.size) unlabelled.push(file);
    for (const key of keys) labelled.set(key, [...(labelled.get(key) ?? []), file]);
  }
  return (key: number) => [...(labelled.get(key) ?? []), ...unlabelled];
}

/** An explicit conflicting episode must not fall back to an absolute-number hint. */
export function matchesEpisodeFile(value: string, season: number, episode: number, absoluteEpisode?: number | null, episodeName?: string | null) {
  const basename = value.split(/[\\/]/).at(-1)!;
  const markers = fileMarkers(value);
  if (markers.length) return markers.some(marker => marker.season === season && marker.episode === episode);
  const compact = `${String(season).padStart(2, "0")}${String(episode).padStart(2, "0")}`;
  if (new RegExp(`(?:^|[^a-z0-9])${compact}(?=$|[^a-z0-9])`, "i").test(basename)) return true;
  // Anime releases use several incompatible absolute orders. When metadata has
  // a meaningful episode title, require that title rather than guessing offsets.
  const normalize = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const expected = normalize(episodeName ?? "");
  if (expected.length >= 8 && expected.split(" ").length >= 2 && !/^(?:episode|chapter|part) \d+$/.test(expected)) {
    return (` ${normalize(basename)} `).includes(` ${expected} `);
  }
  return matchesAbsoluteEpisode(basename, absoluteEpisode);
}

export function matchesEpisodeRelease(value: string, season: number, episode?: number | null, absoluteEpisode?: number | null) {
  const markers = episodeMarkers(value);
  if (markers.length) return markers.some(marker => marker.season === season && (episode == null || marker.episode === episode));
  return matchesSeasonPack(value, season) || (episode != null && matchesEpisodeFile(value, season, episode, absoluteEpisode));
}
