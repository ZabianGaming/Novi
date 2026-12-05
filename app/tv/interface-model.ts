export function isTvInterface(path: string) { return /^\/tv(?:\/|$)/.test(path) && !/^\/tv\/connect(?:\/|$)/.test(path); }
export function tvTitleHref(item: { mediaType: "movie" | "series"; tvdbId: number }, target?: { seasonNumber?: number | null; episodeNumber?: number | null }) {
  const base = `/tv/title/${item.mediaType}/${item.tvdbId}`;
  return target?.seasonNumber != null && target.episodeNumber != null ? `${base}?season=${target.seasonNumber}&episode=${target.episodeNumber}` : base;
}
