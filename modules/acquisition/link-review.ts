import type { TorBoxClient } from "../torbox/client.ts";
import type { TvdbClient } from "../tvdb/client.ts";
import { filesByEpisode } from "./episode-scope.ts";
import { airedEpisodes, coverageKey, identifiedFiles, linkProblem, type LinkFile, type LinkProblem } from "./link-problems.ts";
import { detailedTitle, knownAudio, playingLink, readTitleLinks, recordTitleCheck, titleKeys,
  type AudioCheck, type DetailedTitle, type LinkConnection, type LinkStatus, type LinkTarget, type PlayingLink, type TitleLinks } from "./title-links.ts";

/**
 * Checks the links a title plays and stores what is wrong with them. Opening a
 * season, Check all links, the nightly task and the Curator all use this.
 */
export interface ReviewDependencies {
  connection: LinkConnection;
  tvdb: Pick<TvdbClient, "getTitle" | "englishTranslation">;
  torbox: Pick<TorBoxClient, "cachedFiles">;
  today?: string;
}
/** A new episode gets this many days before a missing link counts as a problem. */
const GRACE_DAYS = 2;
/** TorBox lists ten releases' files per request; this keeps a check within 50 subrequests. */
const MAX_RELEASES = 300;
export const today = () => new Date().toISOString().slice(0, 10);
const daysBefore = (day: string, days: number) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

/** The problem with one playing link, or null. Links chosen by hand are only judged by a check of their audio. */
export function playingProblem(link: PlayingLink, key: number, title: DetailedTitle, files: readonly LinkFile[] | undefined, status: LinkStatus | null): LinkProblem | null {
  if (link.source === "manual") return knownAudio(status, link.row.hash, [link.row.file_path])?.english === false ? "noaudio" : null;
  // One episode at a time, so a large pack is not matched against the whole show.
  const only = key ? { ...title, seasons: title.seasons.filter(season => season.seasonNumber === Math.floor(key / 10000))
    .map(season => ({ ...season, episodes: season.episodes.filter(episode => episode.episodeNumber === key % 10000) })) } : title;
  const problem = linkProblem({ coverage: [key], preset: link.row.preset }, link.row.title, files, only);
  if (problem && problem !== "mixed" && problem !== "fallback" && problem !== "over") return problem;
  const episode = key ? only.seasons[0]?.episodes[0] : undefined;
  const audio = knownAudio(status, link.row.hash, identifiedFiles(files ?? [], only, episode).map(file => file.name));
  if (audio?.english === false) return "noaudio";
  return problem === "mixed" && audio?.english ? linkProblem({ coverage: [key], preset: link.row.preset }, link.row.title.replace(/\b(?:multi|dual|lekto(?:r(?:y|em)?)?)\b/gi, " "), files, only) : problem;
}

/** The files of each cached release that could be one episode. Undefined when it is not cached, or lists nothing. */
export function episodeFiles(cached: ReadonlyMap<string, readonly LinkFile[]>) {
  const index = new Map([...cached].map(([hash, files]) => [hash, files.length ? { files, byEpisode: filesByEpisode(files) } : null]));
  return (hash: string, key: number) => {
    const entry = index.get(hash);
    return entry ? key ? entry.byEpisode(key) : entry.files : undefined;
  };
}

/**
 * Missing episodes count only in seasons Novi is collecting: at least half of
 * the aired episodes have a link. Otherwise every show with a few links saved
 * ahead of time would sit in Needs review.
 */
export function missingKeys(title: DetailedTitle, linked: (key: number) => boolean, asOf: string) {
  const due = daysBefore(asOf, GRACE_DAYS);
  return title.seasons.flatMap(season => {
    const aired = airedEpisodes({ seasons: [season] }, asOf);
    const gaps = aired.filter(episode => !linked(coverageKey(episode.seasonNumber, episode.episodeNumber)));
    if (!gaps.length || (aired.length - gaps.length) * 2 < aired.length) return [];
    return gaps.filter(episode => episode.aired! <= due).map(episode => coverageKey(episode.seasonNumber, episode.episodeNumber));
  });
}

export function titleSummary(title: DetailedTitle, asOf: string) {
  const upcoming = title.seasons.filter(season => season.seasonNumber > 0).flatMap(season => season.episodes)
    .flatMap(episode => episode.aired && episode.aired > asOf ? [episode.aired] : []).sort();
  return { name: title.name, year: title.year, aired: titleKeys(title, asOf).length, next_air: title.mediaType === "series" ? upcoming[0] ?? null : null };
}

/** Checks a title, or some seasons of a show, and returns the links it read with their fresh status. */
export async function reviewTitle(target: LinkTarget & { seasons?: number[] }, deps: ReviewDependencies): Promise<{ title: DetailedTitle; links: TitleLinks }> {
  const asOf = deps.today ?? today();
  const [links, title] = await Promise.all([readTitleLinks(deps.connection, target), detailedTitle(deps.tvdb, target)]);
  const keys = titleKeys(title, asOf, target.seasons);
  const playing = new Map(keys.map(key => [key, playingLink(links, key)]));
  const hashes = [...new Set([...playing.values()].flatMap(link => link?.source === "automatic" ? [link.row.hash] : []))].slice(0, MAX_RELEASES);
  const cached = hashes.length ? await deps.torbox.cachedFiles(hashes, true) : new Map<string, LinkFile[]>();
  const files = episodeFiles(cached);
  const problems: LinkStatus["problems"] = {};
  for (const [key, link] of playing) {
    if (!link || link.source === "automatic" && !hashes.includes(link.row.hash)) continue;
    const problem = playingProblem(link, key, title, files(link.row.hash, key), links.status);
    if (problem) problems[key] = { p: problem, h: link.row.hash };
  }
  const missing = title.mediaType === "series" ? missingKeys(title, key => playingLink(links, key) !== null, asOf) : playing.get(0) ? [] : [0];
  for (const key of missing) if (playing.has(key)) problems[key] = { p: "none" };
  const complete = !target.seasons;
  const summary = titleSummary(title, asOf);
  // A title with nothing saved has no place in the saved list.
  if (links.picks.length || links.manual.length || links.status) await recordTitleCheck(deps.connection, target, summary, keys, problems, complete);
  const earlier = links.status?.problems ?? {};
  const merged = complete ? problems : { ...Object.fromEntries(Object.entries(earlier).filter(([key]) => !playing.has(Number(key)))), ...problems };
  return { title, links: { ...links, status: { review: {}, kept: {}, audio: {}, ...links.status, ...summary, checked_at: complete ? new Date().toISOString() : links.status?.checked_at ?? null, problems: merged } } };
}

interface LinkView {
  source: "manual" | "automatic"; id: string | null; hash: string; release: string; size: number | null; fileSize: number | null;
  /** How many episodes of this title the release is used for. */
  episodes: number; edition: string | null; kept: LinkProblem[]; audio: AudioCheck | null;
}
interface EpisodeView { key: number; episode: number; name: string; aired: string | null; runtimeMinutes: number | null; link: string | null; problem: LinkProblem | null }
export interface TitleView {
  mediaType: "movie" | "series"; tvdbId: number; name: string; year: string | null; imageUrl: string | null; runtimeMinutes: number | null; checkedAt: string | null;
  /** Every link that plays, by reference. Movies list all their versions. */
  links: Record<string, LinkView>; seasons: Array<{ season: number; episodes: EpisodeView[] }>;
  movie: { plays: string | null; problem: LinkProblem | null } | null;
  /** Other manual links saved for the same episodes. */
  others: Array<{ key: number; id: string; release: string }>;
  blocked: Array<{ hash: string; release: string | null; reason: string | null; keys: number[]; blockedAt: string | null }>;
}

/** What the title popup shows. Stored problems count only while the same link still plays. */
export function titleView(title: DetailedTitle, links: TitleLinks): TitleView {
  const { status } = links, views: TitleView["links"] = {};
  const problemOf = (key: number, hash?: string) => { const found = status?.problems[key]; return found && found.h === hash ? found.p : null; };
  const reference = (link: PlayingLink) => link.source === "manual" && title.mediaType === "movie" ? link.row.id : `${link.source}:${link.row.hash}`;
  function add(link: PlayingLink) {
    const name = reference(link), manual = link.source === "manual" ? link.row : null;
    views[name] ??= { source: link.source, id: manual?.id ?? null, hash: link.row.hash, release: link.row.title, size: link.row.size, fileSize: manual?.file_size ?? null, episodes: 0,
      edition: title.mediaType === "movie" ? manual?.edition ?? "theatrical" : null, kept: status?.kept[link.row.hash] ?? [], audio: knownAudio(status, link.row.hash, manual ? [manual.file_path] : []) };
    views[name].episodes++;
    return name;
  }
  const shown = new Set<string>();
  const seasons = title.mediaType === "movie" ? [] : title.seasons.filter(season => season.seasonNumber > 0 && season.episodes.length).sort((a, b) => a.seasonNumber - b.seasonNumber).map(season => ({
    season: season.seasonNumber,
    episodes: season.episodes.filter(episode => episode.episodeNumber > 0).sort((a, b) => a.episodeNumber - b.episodeNumber).map(episode => {
      const key = coverageKey(episode.seasonNumber, episode.episodeNumber), link = playingLink(links, key);
      if (link?.source === "manual") shown.add(link.row.id);
      return { key, episode: episode.episodeNumber, name: episode.name, aired: episode.aired, runtimeMinutes: episode.runtimeMinutes ?? title.runtime,
        link: link && add(link), problem: problemOf(key, link?.row.hash) };
    }),
  }));
  let movie: TitleView["movie"] = null;
  if (title.mediaType === "movie") {
    const plays = playingLink(links, 0);
    for (const row of links.picks) add({ source: "automatic", row });
    for (const row of links.manual) { add({ source: "manual", row }); shown.add(row.id); }
    movie = { plays: plays && reference(plays), problem: problemOf(0, plays?.row.hash) };
  }
  return {
    mediaType: title.mediaType, tvdbId: title.tvdbId, name: title.name, year: title.year, imageUrl: title.imageUrl, runtimeMinutes: title.runtime, checkedAt: status?.checked_at ?? null,
    links: views, seasons, movie,
    others: links.manual.filter(row => !shown.has(row.id)).map(row => ({ key: coverageKey(row.season, row.episode), id: row.id, release: row.title })),
    blocked: links.blocked.map(row => ({ hash: row.hash, release: row.title, reason: row.reason, keys: row.coverage, blockedAt: row.blocked_at })),
  };
}
