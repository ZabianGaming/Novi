export interface SubtitleConfiguration { openSubtitlesApiKey: string | null; configured: boolean; }

export function getSubtitleConfiguration(): SubtitleConfiguration {
  const key = typeof process.env.OPENSUBTITLES_API_KEY === "string" ? process.env.OPENSUBTITLES_API_KEY.trim() : "";
  return { openSubtitlesApiKey: key || null, configured: Boolean(key) };
}
