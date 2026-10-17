export interface PlaybackHrefContext {
  isAnime?: boolean; absoluteEpisode?: number | null;
  tvdbId: number; mediaType: "series" | "movie"; name: string; year?: string | null; imdbId?: string | null;
  seasonNumber?: number | null; episodeNumber?: number | null; episodeTvdbId?: number | null; episodeName?: string | null; imageUrl?: string | null;
}

/**
 * Build the query a watch page needs. `resume: false` is recorded as `resume=0`
 * so the player knows to ignore saved progress; the default stays absent so
 * every existing link keeps resuming exactly as before.
 */
export function playbackSearchParams(context: PlaybackHrefContext, options: { resume?: boolean }) {
  const parameters = new URLSearchParams();
  parameters.set("tvdbId", String(context.tvdbId));
  parameters.set("mediaType", context.mediaType);
  parameters.set("name", context.name);
  if (context.isAnime) parameters.set("isAnime", "1");
  if (Number.isInteger(context.absoluteEpisode)) parameters.set("absoluteEpisode", String(context.absoluteEpisode));
  if (context.year) parameters.set("year", context.year);
  if (context.imdbId) parameters.set("imdbId", context.imdbId);
  if (Number.isInteger(context.seasonNumber)) parameters.set("season", String(context.seasonNumber));
  if (Number.isInteger(context.episodeNumber)) parameters.set("episode", String(context.episodeNumber));
  if (Number.isInteger(context.episodeTvdbId)) parameters.set("episodeTvdbId", String(context.episodeTvdbId));
  if (context.episodeName) parameters.set("episodeName", context.episodeName);
  if (context.imageUrl) parameters.set("imageUrl", context.imageUrl);
  if (options.resume === false) parameters.set("resume", "0");
  return parameters;
}
