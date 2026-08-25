/**
 * Anime audio is a hard ordering tier, not another weighted preference. A
 * dual/English release must beat a Japanese-only release before quality and
 * size are compared inside that tier.
 */
export type AnimeAudioTier = 1 | 2;

const ENGLISH_AUDIO = /(?:^|[ ._\-[\]()])(?:dual[ ._-]*audio|multi[ ._-]*audio|(?:english|eng)[ ._-]*(?:audio|dub(?:bed)?)|dub(?:bed)?)(?:$|[ ._\-[\]()])/i;

export function animeAudioTier(releaseName: string): AnimeAudioTier {
  return ENGLISH_AUDIO.test(releaseName) ? 2 : 1;
}

export function animeAudioLabel(releaseName: string) {
  return animeAudioTier(releaseName) === 2 ? "Dual / English audio" : "Japanese audio with English subtitles";
}

/** Common absolute-number forms: E15, EP15, Episode 15, and `Title - 15`. */
export function absoluteEpisodePatterns(episode: number) {
  if (!Number.isSafeInteger(episode) || episode < 0) return [];
  const number = String(episode);
  return [
    new RegExp(`(?:^|[^a-z0-9])(?:e|ep|episode)[ ._-]*0*${number}(?:v\\d+)?(?:[^0-9]|$)`, "i"),
    new RegExp(`(?:^|\\s|\\])-[ ._-]*0*${number}(?:v\\d+)?(?:\\s|\\[|\\(|\\.|_|-|$)`, "i"),
  ];
}

export function matchesAbsoluteEpisode(value: string, episode?: number | null) {
  return typeof episode === "number" && absoluteEpisodePatterns(episode).some((pattern) => pattern.test(value));
}

export function needsAnimeAudioUpgrade(audioTiers: Array<number | null | undefined>) {
  return audioTiers.length > 0 && audioTiers.some((tier) => (tier || 1) < 2);
}

export function animeUpgradeDue(checkedAt: Array<string | null | undefined>, now = Date.now(), intervalMs = 6 * 60 * 60 * 1000) {
  const latest = Math.max(0, ...checkedAt.map((value) => value ? Date.parse(value) || 0 : 0));
  return !latest || now - latest >= intervalMs;
}
