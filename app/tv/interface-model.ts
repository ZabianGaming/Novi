export const tvViews = ["home", "movie", "series", "watchlist", "search", "settings"] as const;
export type TvView = typeof tvViews[number];
export function tvView(value: unknown): TvView { return tvViews.includes(value as TvView) ? value as TvView : "home"; }
export function isTvInterface(path: string) { return /^\/tv(?:\/|$)/.test(path) && !/^\/tv\/connect(?:\/|$)/.test(path); }
export function tvTitleHref(item: { mediaType: "movie" | "series"; tvdbId: number }, target?: { seasonNumber?: number | null; episodeNumber?: number | null }) {
  const base = `/tv/title/${item.mediaType}/${item.tvdbId}`;
  return target?.seasonNumber != null && target.episodeNumber != null ? `${base}?season=${target.seasonNumber}&episode=${target.episodeNumber}` : base;
}
export function boundedPage(value: unknown, maximum = 420) { const text = typeof value === "string" ? value : "0"; return /^\d{1,6}$/.test(text) ? Math.min(maximum, Number(text)) : 0; }
