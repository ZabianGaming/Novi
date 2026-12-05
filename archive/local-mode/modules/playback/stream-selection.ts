import type { MediaStream } from "../media-sources/types.ts";
import type { PlaybackPolicy } from "./policy.ts";

function languageRank(language: string | null, preferences: string[]) { if (!language) return preferences.length + 2; const normalized = language.toLowerCase(); const index = preferences.findIndex((entry) => normalized === entry.toLowerCase()); return index < 0 ? preferences.length + 1 : index; }

export function selectAudioStream(streams: MediaStream[], explicit: number | null | undefined, policy: PlaybackPolicy) {
  const audio = streams.filter((stream) => stream.type === "audio");
  if (explicit != null) return audio.find((stream) => stream.index === explicit) ?? null;
  return audio.sort((left, right) => languageRank(left.language, policy.preferredAudioLanguages) - languageRank(right.language, policy.preferredAudioLanguages) || Number(right.isDefault) - Number(left.isDefault) || left.index - right.index)[0] ?? null;
}

export function selectSubtitleStream(streams: MediaStream[], explicit: number | null | "off" | undefined, audioLanguage: string | null, policy: PlaybackPolicy) {
  if (explicit === "off" || explicit === null) return null;
  const subtitles = streams.filter((stream) => stream.type === "subtitle");
  if (typeof explicit === "number") return subtitles.find((stream) => stream.index === explicit) ?? null;
  const forced = subtitles.find((stream) => stream.isForced && (!stream.language || stream.language !== audioLanguage));
  if (forced) return forced;
  if (!policy.automaticSubtitles) return null;
  return subtitles.sort((left, right) => languageRank(left.language, policy.preferredSubtitleLanguages) - languageRank(right.language, policy.preferredSubtitleLanguages) || Number(left.isHearingImpaired !== policy.hearingImpairedSubtitles) - Number(right.isHearingImpaired !== policy.hearingImpairedSubtitles) || Number(right.isDefault) - Number(left.isDefault))[0] ?? null;
}
