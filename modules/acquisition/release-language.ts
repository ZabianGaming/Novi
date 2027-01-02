import type { ReleaseLanguagePreference } from "../profiles/streaming-profile.ts";

const ENGLISH_AUDIO = /(?:^|[ ._\-[\]()])(?:dual[ ._-]+audio|english[ ._-]+audio|eng(?:lish)?[ ._-]+dub(?:bed)?|dub(?:bed)?[ ._-]+eng(?:lish)?)(?:[ ._\-[\]()]|$)/i;
const NON_ENGLISH_AUDIO = /(?:^|[ ._\-[\]()])(?:(?:ukr|ukrainian|rus|russian|jpn|japanese|kor|korean|hin|hindi|tam|tamil|tel|telugu|spa|spanish|latino|castellano|fre|french|ger|german|ita|italian|por|portuguese|pol|polish|dut|dutch|ara|arabic)[ ._-]+(?:dub(?:bed)?|audio)|(?:dub(?:bed)?|audio)[ ._-]+(?:ukr|ukrainian|rus|russian|jpn|japanese|kor|korean|hin|hindi|tam|tamil|tel|telugu|spa|spanish|latino|castellano|fre|french|ger|german|ita|italian|por|portuguese|pol|polish|dut|dutch|ara|arabic)|vostfr)(?:[ ._\-[\]()]|$)/i;

const FOREIGN_TAG = "ukr|ukrainian|rus|russian|jpn|japanese|kor|korean|hin|hindi|tam|tamil|tel|telugu|spa|esp|spanish|latino|castellano|fre|fra|french|vff|vfq|truefrench|ger|deu|german|ita|italian|por|ptbr|portuguese|pol|polish|dut|nld|dutch|ara|arabic|chi|zho|chinese|mandarin|cantonese|tur|turkish|tha|thai|vie|vietnamese|ind|indonesian|ces|cze|czech|swe|swedish|nor|norwegian|dan|danish|fin|finnish|hun|hungarian|ron|rum|romanian|heb|hebrew|gre|ell|greek|per|fas|persian|ben|bengali|mal|malayalam|kan|kannada|pun|punjabi";
const FOREIGN_WORD = new RegExp(`\\b(?:${FOREIGN_TAG})\\b`, "i");
const FOREIGN_SHORT_TAG = /\b(?:fr|de|es|it|pt|ru|uk|ja|jp|ko|kr|zh|cn|hi|ta|te|pl|nl|ar|tr|th|vi|id|cs|sv|da|fi|hu|ro|he|el|fa|bn|ml|kn|pa)\b/i;
const SUBTITLE_TAG = new RegExp(`\\b(?:sub(?:title)?s?[ ._-]+(?:${FOREIGN_TAG})|(?:${FOREIGN_TAG})[ ._-]+sub(?:title)?s?)\\b`, "gi");

/**
 * Releases made for Russian or Ukrainian viewers often name no language: only a
 * Cyrillic title, a dubbing studio, or a voice-over tag (MVO/DVO). Their English
 * track, if any, is rarely the first.
 */
const RUSSIAN_RELEASE = /\p{Script=Cyrillic}|(?<![\p{L}\p{N}])(?:hd[ ._-]?rezka|lost[ ._-]?film|new[ ._-]?studio|cold[ ._-]?film|alex[ ._-]?film|idea[ ._-]?film|baibako|jaskier|rudub|ultradox|red[ ._-]head[ ._-]sound|pazl[ ._-]?voice|gears[ ._-]media|viruse[ ._-]?project|[md]vo)(?![\p{L}\p{N}])/iu;

export function withoutTitle(value: string, title?: string) {
  const words = title?.match(/[\p{L}\p{N}]+/gu);
  if (!words?.length) return value;
  return value.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${words.join("[^\\p{L}\\p{N}]+")}(?=$|[^\\p{L}\\p{N}])`, "giu"), "$1");
}

const MIXED_LANGUAGES = /(?:^|[ ._\-[\]()+])(?:multi|dual)(?![ ._-]*(?:sub|disc|layer|cam))(?=[ ._\-[\]()+]|$)/i;

/**
 * "MULTI" and "DUAL" releases carry several languages without naming them, and
 * usually start in the one their group is for (French, Portuguese, Hindi...).
 * `names` are the title's own words, such as "Dual Survival", which never count.
 */
export function mayStartInAnotherLanguage(value: string, names: ReadonlyArray<string | null | undefined> = []) {
  return MIXED_LANGUAGES.test(names.reduce<string>((text, name) => withoutTitle(text, name ?? undefined), value));
}

export function acceptsPlaybackLanguage(value: string, isAnime = false, preference?: ReleaseLanguagePreference, title?: string, episodeName?: string | null) {
  if (preference === "any") return true;
  if (preference === "english") {
    const tags = withoutTitle(withoutTitle(value, title), episodeName ?? undefined)
      .replace(/_/g, " ").replace(SUBTITLE_TAG, " ");
    if (RUSSIAN_RELEASE.test(tags) || NON_ENGLISH_AUDIO.test(tags) || FOREIGN_WORD.test(tags)) return false;
    return !(tags.match(/\[[^\]]+\]|\([^()]+\)/g) ?? []).some(tag =>
      tag.slice(1, -1).trim().split(/[+/, ._-]+/).every(code => /^(?:[a-z]{2}|eng)$/i.test(code)) && FOREIGN_SHORT_TAG.test(tag));
  }
  // Background library work without a viewer keeps its existing anime fallback.
  if (isAnime || ENGLISH_AUDIO.test(value)) return true;
  return !NON_ENGLISH_AUDIO.test(value);
}
