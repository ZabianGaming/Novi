export interface SubtitleConfiguration { subDlApiKey: string | null; openSubtitlesApiKey: string | null; subDlConfigured: boolean; openSubtitlesConfigured: boolean; configured: boolean; }

export function getSubtitleConfiguration(): SubtitleConfiguration {
  const subDl = typeof process.env.SUBDL_API_KEY === "string" ? process.env.SUBDL_API_KEY.trim() : "";
  const openSubtitles = typeof process.env.OPENSUBTITLES_API_KEY === "string" ? process.env.OPENSUBTITLES_API_KEY.trim() : "";
  return { subDlApiKey: subDl || null, openSubtitlesApiKey: openSubtitles || null, subDlConfigured: Boolean(subDl), openSubtitlesConfigured: Boolean(openSubtitles), configured: Boolean(subDl || openSubtitles) };
}
