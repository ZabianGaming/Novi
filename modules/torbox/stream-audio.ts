/** One audio track as TorBox lists it beside a converted stream. */
interface StreamAudioTrack { language?: unknown; title?: unknown; default?: unknown }

const ENGLISH = /^(?:en|eng|english)(?:[-_][a-z]+)?$/i;
const JAPANESE = /^(?:ja|jpn|japanese)(?:[-_][a-z]+)?$/i;
const UNKNOWN = /^(?:und|unk|unknown|mis|mul|zxx|qaa)?$/i;
const SECONDARY = /comment|descri/i;

/**
 * Which track an English-preferring viewer should hear. `index` counts audio
 * tracks from 0, as TorBox's `chosen_audio_index` does; null keeps the file's
 * default. `missing` is true only when every track names another language, so an
 * unlabelled track never counts against a copy. Japanese audio never does
 * either: a copy of an anime without a dub is still the right one to play.
 */
export function englishAudio(tracks: unknown): { index: number | null; missing: boolean } {
  const list = (Array.isArray(tracks) ? tracks : []) as StreamAudioTrack[];
  const languages = list.map(track => typeof track?.language === "string" ? track.language.trim() : "");
  const standard = Math.max(0, list.findIndex(track => track?.default === true));
  if (!list.length || ENGLISH.test(languages[standard]) || UNKNOWN.test(languages[standard])) return { index: null, missing: false };
  const english = languages.findIndex((language, index) => ENGLISH.test(language) && !SECONDARY.test(String(list[index].title ?? "")));
  if (english >= 0) return { index: english, missing: false };
  return { index: null, missing: languages.every(language => !UNKNOWN.test(language) && !ENGLISH.test(language) && !JAPANESE.test(language)) };
}
