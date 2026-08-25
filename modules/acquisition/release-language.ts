const ENGLISH_AUDIO = /(?:^|[ ._\-[\]()])(?:dual[ ._-]+audio|english[ ._-]+audio|eng(?:lish)?[ ._-]+dub(?:bed)?|dub(?:bed)?[ ._-]+eng(?:lish)?)(?:[ ._\-[\]()]|$)/i;
const NON_ENGLISH_AUDIO = /(?:^|[ ._\-[\]()])(?:(?:ukr|ukrainian|rus|russian|jpn|japanese|kor|korean|hin|hindi|tam|tamil|tel|telugu|spa|spanish|latino|castellano|fre|french|ger|german|ita|italian|por|portuguese|pol|polish|dut|dutch|ara|arabic)[ ._-]+(?:dub(?:bed)?|audio)|(?:dub(?:bed)?|audio)[ ._-]+(?:ukr|ukrainian|rus|russian|jpn|japanese|kor|korean|hin|hindi|tam|tamil|tel|telugu|spa|spanish|latino|castellano|fre|french|ger|german|ita|italian|por|portuguese|pol|polish|dut|dutch|ara|arabic)|vostfr)(?:[ ._\-[\]()]|$)/i;

/**
 * Unmarked scene releases conventionally use their primary/default language.
 * Novi rejects an explicitly non-English dub for normal video. Anime keeps the
 * Japanese-audio fallback and upgrades it later through its audio-tier policy.
 */
export function acceptsPlaybackLanguage(value: string, isAnime = false) {
  if (isAnime || ENGLISH_AUDIO.test(value)) return true;
  return !NON_ENGLISH_AUDIO.test(value);
}
