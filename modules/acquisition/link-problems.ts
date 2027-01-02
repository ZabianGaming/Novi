import { PLAYBACK_QUALITY_PROFILES } from "../profiles/playback-quality.ts";
import { playbackResolutionUtility, savedFileLevel, type SavedFileLevel } from "../profiles/streaming-profile.ts";
import type { EpisodeDetail, TitleDetail } from "../tvdb/client.ts";
import { matchesEpisodeFile } from "./episode-scope.ts";
import { evaluateReleaseIdentity } from "./release-identity.ts";
import { acceptsPlaybackLanguage, mayStartInAnotherLanguage } from "./release-language.ts";
import { mayDefaultToSpanish, unwantedRelease } from "./unwanted-release.ts";

/**
 * What is wrong with a saved link, judged by its release name and cached files.
 * Hosted Novi and the Curator share this, so both flag the same links.
 */
export const PROBLEMS = {
  theater: "Theater recording or pre-release copy",
  "3d": "3D copy",
  rifftrax: "RiffTrax commentary version",
  language: "Not an English release, so Novi skips it",
  noaudio: "No English audio",
  uncached: "No longer cached in TorBox",
  file: "No file in this release matches the title, so Novi skips it",
  none: "No link",
  mixed: "May not start in English",
  over: "Over the size limit, so Novi searches first",
  fallback: "Lower quality than the preset wants. Novi plays it until a better copy appears",
} as const;
export type LinkProblem = keyof typeof PROBLEMS;
/** Problems the owner may choose to live with. The rest mean the link cannot play as intended. */
const KEEPABLE: readonly LinkProblem[] = ["theater", "3d", "rifftrax", "mixed", "over", "fallback"];
export const canKeep = (problem: LinkProblem) => KEEPABLE.includes(problem);
/** A replacement must be free of problems, or at least have a milder one. */
export const problemSeverity = (problem: LinkProblem | null) => problem === null ? 0 : ["fallback", "over", "mixed"].indexOf(problem) + 1 || 4;

export interface LinkFile { name: string; size: number | null }
export type LinkTitle = Pick<TitleDetail, "name" | "year" | "mediaType" | "runtime" | "seasons"> & { titleAliases?: readonly string[]; genres?: readonly string[] };
type LinkEpisode = Pick<EpisodeDetail, "seasonNumber" | "episodeNumber" | "name" | "runtimeMinutes" | "aired">;

const video = /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts|mpg|mpeg)$/i;
const extras = /(?:^|[/\\ ._-])(?:sample|trailer|featurette|extras?(?![ ._-]+(?:terrestrial|ordinary|man)(?:[^a-z]|$))|behind[ ._-]+the[ ._-]+scenes)(?:[/\\ ._-]|$)/i;
const fileTitle = (name: string) => name.split(/[\\/]/).at(-1)!.replace(video, "").replace(/^\d{1,3}[.)][ ._-]+/, "");
export const coverageKey = (season: number, episode: number) => season * 10000 + episode;

export function airedEpisodes<T extends Pick<LinkTitle, "seasons">>(title: T, asOf: string): T["seasons"][number]["episodes"] {
  return title.seasons.flatMap(season => season.seasonNumber > 0 ? season.episodes.filter(episode =>
    episode.aired && episode.aired <= asOf && episode.episodeNumber > 0) : []);
}

/** Files that belong to the title (or episode) by name, as playback identifies them. */
export function identifiedFiles<T extends LinkFile>(files: readonly T[], title: LinkTitle, episode?: LinkEpisode): T[] {
  return files.filter(file => {
    if (!video.test(file.name) || extras.test(file.name)) return false;
    return (episode ? matchesEpisodeFile(file.name, episode.seasonNumber, episode.episodeNumber, null, episode.name)
      : evaluateReleaseIdentity(fileTitle(file.name), { title: title.name, titleAliases: title.titleAliases, year: title.year, mediaType: "movie" }).accepted)
      && acceptsPlaybackLanguage(file.name, false, "english", title.name, episode?.name);
  });
}

function filesWithLevel<T extends LinkFile>(files: readonly T[], title: LinkTitle, preset: string, episode: LinkEpisode | undefined, releaseTitle: string) {
  const names = [title.name, ...(title.titleAliases ?? []), episode?.name];
  if (unwantedRelease(releaseTitle, names)) return [];
  const profile = PLAYBACK_QUALITY_PROFILES.find(entry => entry.id === preset) ?? PLAYBACK_QUALITY_PROFILES[1];
  const streaming = { preset: profile.id, gbPerHour: profile.gbPerHour, releaseLanguage: "english" as const };
  return identifiedFiles(files, title, episode).filter(file => !unwantedRelease(file.name, names)).map(file => {
    const name = fileTitle(file.name);
    const format = playbackResolutionUtility(name) === 0.4 ? releaseTitle || name : name;
    return { file, level: savedFileLevel(format, file.size, streaming, { mediaType: title.mediaType, individualFile: true,
      runtimeMinutes: episode?.runtimeMinutes || title.runtime || (episode ? 45 : 120) }) };
  });
}

/**
 * How well a release's file for the title (or episode) suits saving: "good",
 * "larger", "fallback", or null when Novi would not play it straight away.
 */
export function savedLevel(files: readonly LinkFile[], title: LinkTitle, preset: string, episode?: LinkEpisode, releaseTitle = ""): SavedFileLevel | null {
  const levels = filesWithLevel(files, title, preset, episode, releaseTitle).map(entry => entry.level);
  return (["good", "larger", "fallback"] as const).find(level => levels.includes(level)) ?? null;
}

/** Files good enough that no better copy is needed. */
export function matchingFiles<T extends LinkFile>(files: readonly T[], title: LinkTitle, preset: string, episode?: LinkEpisode, releaseTitle = ""): T[] {
  return filesWithLevel(files, title, preset, episode, releaseTitle).filter(entry => entry.level && entry.level !== "fallback").map(entry => entry.file);
}

/** The most serious problem with a saved link, or null. `files` is undefined when the release is not cached. */
export function linkProblem(row: { coverage: readonly number[]; preset: string }, release: string, files: readonly LinkFile[] | undefined, title: LinkTitle): LinkProblem | null {
  const episodes: Array<LinkEpisode | undefined> = title.mediaType === "series"
    ? airedEpisodes(title, "9999-12-31").filter(episode => row.coverage.includes(coverageKey(episode.seasonNumber, episode.episodeNumber))) : [undefined];
  const names = [title.name, ...(title.titleAliases ?? []), ...episodes.map(episode => episode?.name)];
  const unwanted = unwantedRelease(release, names);
  if (unwanted) return unwanted;
  if (!acceptsPlaybackLanguage(release, false, "english", title.name, episodes.length === 1 ? episodes[0]?.name : undefined)) return "language";
  if (!files) return "uncached";
  const identified = episodes.map(episode => identifiedFiles(files, title, episode));
  // Episodes TheTVDB no longer lists cannot be checked.
  if (identified.some(matches => !matches.length)) return "file";
  for (const matches of identified) {
    const reasons = matches.map(file => unwantedRelease(file.name, names));
    if (reasons.every(Boolean)) return reasons[0];
  }
  const isAnime = title.genres?.some(genre => genre.toLowerCase() === "anime");
  if (mayDefaultToSpanish(release) || !isAnime && mayStartInAnotherLanguage(release, names)) return "mixed";
  const levels = episodes.map(episode => savedLevel(files, title, row.preset, episode, release));
  return levels.includes(null) ? "over" : levels.includes("fallback") ? "fallback" : null;
}
