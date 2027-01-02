import { playbackResolutionUtility, savedFileLevel } from "../profiles/streaming-profile.ts";
import { filesByEpisode, holdsSeveralEpisodes, labelledEpisodes, matchesEpisodeFile } from "./episode-scope.ts";
import { audioOf, streamingFor, type ActionDependencies, type ActionTarget } from "./link-actions.ts";
import { airedEpisodes, coverageKey, identifiedFiles, type LinkFile } from "./link-problems.ts";
import { today } from "./link-review.ts";
import { packScope } from "./pack-coverage.ts";
import { rankBrowserCandidates } from "./playback-profile.ts";
import { acceptsPlaybackLanguage, mayStartInAnotherLanguage } from "./release-language.ts";
import { isRelevantRelease, isUnwantedFor } from "./release-selection.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../profiles/search-profiles.ts";
import { SavedMediaError } from "./saved-media-store.ts";
import { detectEdition, isMainVideo, type Edition } from "./saved-media-types.ts";
import { detailedTitle, readTitleLinks, recordLinkAudio, type AudioCheck, type DetailedTitle } from "./title-links.ts";
import type { EpisodeDetail } from "../tvdb/client.ts";
import { magnetInfoHash } from "./torrent-hash.ts";

/** Choosing a release by hand: searching for it, then matching its files for review. */
export type ReleaseFit = "good" | "larger" | "low" | "over" | "mixed" | "language" | "unwanted" | "unknown";
export interface ReleaseOption {
  hash: string; magnet: string; release: string; size: number | null; cached: boolean; seeders: number | null;
  /** "seasons" holds several seasons or the whole show. */
  kind: "movie" | "episode" | "season" | "seasons" | "unknown"; seasons: number[];
  resolution: "2160p" | "1080p" | "720p" | "sd" | null; edition: Edition;
  /** Aired episodes a cached pack really holds, and how many of them were asked for. */
  episodes: number | null; wanted: number | null;
  /** GB per hour over those episodes, or over what the name claims. Null when unknown. */
  perHour: number | null; fit: ReleaseFit; blocked: boolean; current: boolean;
}
export interface ReleaseSearch { releases: ReleaseOption[]; failed: string[] }
const MAX_RELEASES = 80;
/** Cached packs whose files are read, ten per TorBox request. */
const MAX_LISTED_PACKS = 30;

function resolutionOf(name: string): ReleaseOption["resolution"] {
  const utility = playbackResolutionUtility(name);
  return utility === 1 ? "2160p" : utility === 0.76 ? "1080p" : utility === 0.48 ? "720p" : utility === 0.22 ? "sd" : null;
}

/**
 * One indexer search for the episode, season, show or movie. `wide` asks for
 * packs of the whole show; `edition` adds a cut to a movie's search.
 */
export async function searchReleases(target: ActionTarget, deps: ActionDependencies, { wide = false, edition, force = false }: { wide?: boolean; edition?: Edition; force?: boolean } = {}): Promise<ReleaseSearch> {
  const [title, links] = await Promise.all([detailedTitle(deps.tvdb, target), readTitleLinks(deps.connection, target)]);
  const movie = target.mediaType === "movie", name = title.name.replace(/\s*\((\d{4})\)\s*$/, " $1");
  const season = !movie && !wide && target.seasons?.length === 1 ? target.seasons[0] : null, episode = season !== null ? target.episode ?? null : null;
  const label = season === null ? "" : ` S${String(season).padStart(2, "0")}${episode === null ? "" : `E${String(episode).padStart(2, "0")}`}`;
  const cut = movie && edition && edition !== "unknown" && edition !== "theatrical" ? ` ${edition.replaceAll("-", " ")}` : "";
  const query = movie ? `${name}${title.year ? ` ${title.year}` : ""}${cut}` : season === null && /^ended$/i.test(title.status ?? "") ? `${name} complete` : `${name}${label}`;
  const isAnime = title.genres.some(genre => genre.toLowerCase() === "anime");
  const input = { title: title.name, titleAliases: title.titleAliases, year: title.year, imdbId: title.imdbId, mediaType: target.mediaType, isAnime, query, season, episode, cachedPackSearch: !movie };
  const response = await deps.search(query, { imdbId: title.imdbId, mediaType: target.mediaType, ...(season !== null ? { season } : {}), ...(episode !== null ? { episode } : {}) }, undefined, { force });
  const streaming = streamingFor(deps.preset ?? "balanced");
  // Someone choosing for a season or show wants packs; single episodes would bury them.
  const relevant = response.results.filter(item => item.protocol !== "newznab" && isRelevantRelease(item, input, "any")
    && (movie || episode !== null || packScope(item.title).kind !== "episode" || holdsSeveralEpisodes(item.title)));
  const unique = new Map<string, (typeof relevant)[number]>();
  for (const item of rankBrowserCandidates(relevant, { ...BUILT_IN_SEARCH_PROFILES[1], streaming }, input)) {
    const hash = magnetInfoHash(item.sourceUrl ?? "");
    if (hash && !unique.has(hash) && unique.size < MAX_RELEASES) unique.set(hash, item);
  }
  const cached = unique.size ? await deps.torbox.cachedHashes([...unique.keys()]) : new Set<string>();
  const asOf = deps.today ?? today(), wanted = target.seasons ?? title.seasons.map(item => item.seasonNumber);
  const scopes = new Map([...unique].map(([hash, item]) => [hash, claimed(item.title, title, movie, asOf)]));
  const packs = movie ? [] : [...unique.keys()].filter(hash => cached.has(hash) && scopes.get(hash)!.kind !== "episode"
    && (!scopes.get(hash)!.seasons.length || scopes.get(hash)!.seasons.some(number => wanted.includes(number)))).slice(0, MAX_LISTED_PACKS);
  const listed = packs.length ? await deps.torbox.cachedFiles(packs, true) : new Map<string, LinkFile[]>();
  const aired = new Map(airedEpisodes(title, asOf).map(item => [coverageKey(item.seasonNumber, item.episodeNumber), item]));
  for (const [hash, files] of listed) scopes.set(hash, held(files, scopes.get(hash)!, aired, title, wanted));
  const inUse = new Set([...links.picks, ...links.manual].map(row => row.hash));
  const releases = [...unique].map(([hash, item]): ReleaseOption => {
    const scope = scopes.get(hash)!;
    // Torrentio reports one file's size even for a pack, so without a file list a pack's size is unknown.
    const reported = item.size && item.size > 0 && (movie || scope.kind === "episode" || item.providerId !== "torrentio") ? Math.round(item.size) : null, size = scope.size ?? reported;
    return { hash, magnet: `magnet:?xt=urn:btih:${hash}`, release: item.title, size, cached: cached.has(hash), seeders: item.seeders, kind: scope.kind, seasons: scope.seasons, episodes: scope.episodes ?? null, wanted: scope.wanted ?? null,
      resolution: resolutionOf(item.title), edition: detectEdition(item.title), perHour: size && scope.minutes ? Math.round(size / 1e7 / (scope.minutes / 60)) / 100 : null,
      fit: fitOf(item.title, size, scope, title, streaming, isAnime, input), current: inUse.has(hash),
      blocked: links.blocked.some(row => row.hash === hash && (movie || row.coverage.some(key => wanted.includes(Math.floor(key / 10000)) && (episode === null || key % 10000 === episode)))) };
  });
  // A pack without any of the episodes asked for is no use here.
  const useful = releases.filter(item => movie || item.kind === "episode" || item.wanted !== 0 && (!item.seasons.length || item.seasons.some(number => wanted.includes(number))));
  return { releases: useful, failed: response.providers.filter(provider => provider.status === "failed").map(provider => provider.name) };
}

interface Scope { kind: ReleaseOption["kind"]; seasons: number[]; minutes: number | null; longest: number; size?: number; episodes?: number; wanted?: number }
/** What a cached pack's own files hold, which beats whatever its name or an indexer says. */
function held(files: readonly LinkFile[], scope: Scope, aired: ReadonlyMap<number, EpisodeDetail>, title: DetailedTitle, wanted: readonly number[]): Scope {
  const videos = files.filter(file => isMainVideo({ ...file, streamable: true })), keys = new Set(labelledEpisodes(videos).filter(key => aired.has(key)));
  if (!keys.size) return { ...scope, size: videos.reduce((sum, file) => sum + (file.size ?? 0), 0) || undefined };
  const seasons = [...new Set([...keys].map(key => Math.floor(key / 10000)))].sort((a, b) => a - b), minutes = [...keys].reduce((sum, key) => sum + (aired.get(key)!.runtimeMinutes || title.runtime || 45), 0);
  // Unaired or unlabelled extras would distort the average, so only matched files count towards it.
  const size = videos.filter(file => labelledEpisodes([file]).some(key => keys.has(key))).reduce((sum, file) => sum + (file.size ?? 0), 0);
  return { kind: seasons.length > 1 ? "seasons" : "season", seasons, minutes, longest: minutes / keys.size, size: size || undefined, episodes: keys.size, wanted: [...keys].filter(key => wanted.includes(Math.floor(key / 10000))).length };
}

/** Part of a season, as in "S03E01-E03". */
function episodeRange(release: string) {
  const match = /(?:^|[^a-z0-9])s(\d{1,3})[ ._-]*e(\d{1,4})[ ._]*-[ ._]*(?:s\d{1,3})?e?(\d{1,4})(?![a-z0-9])/i.exec(release);
  return match && Number(match[3]) > Number(match[2]) ? { season: Number(match[1]), first: Number(match[2]), last: Number(match[3]) } : null;
}

/** What a release's name says it holds, and how long that runs. */
function claimed(release: string, title: DetailedTitle, movie: boolean, asOf: string): Scope {
  if (movie) return { kind: "movie", seasons: [], minutes: title.runtime || 120, longest: title.runtime || 120 };
  const aired = airedEpisodes(title, asOf), minutes = (episodes: typeof aired) => episodes.reduce((sum, episode) => sum + (episode.runtimeMinutes || title.runtime || 45), 0);
  const typical = aired.length ? minutes(aired) / aired.length : title.runtime || 45;
  const scope = packScope(release);
  if (scope.kind === "episode") {
    const range = episodeRange(release);
    const episodes = aired.filter(episode => range ? episode.seasonNumber === range.season && episode.episodeNumber >= range.first && episode.episodeNumber <= range.last
      : matchesEpisodeFile(release, episode.seasonNumber, episode.episodeNumber));
    if (range) return { kind: "season", seasons: episodes.length ? [range.season] : [], minutes: episodes.length ? minutes(episodes) : null, longest: typical };
    return { kind: "episode", seasons: [...new Set(episodes.map(episode => episode.seasonNumber))], minutes: episodes.length ? minutes(episodes) : typical, longest: typical };
  }
  const all = [...new Set(aired.map(episode => episode.seasonNumber))];
  const seasons = scope.kind === "season" ? all.filter(number => number === scope.season) : scope.kind === "seasons" ? all.filter(number => number >= scope.first && number <= scope.last) : scope.kind === "series" ? all : [];
  return { kind: scope.kind === "season" ? "season" : scope.kind === "unknown" ? "unknown" : "seasons", seasons,
    minutes: seasons.length ? minutes(aired.filter(episode => seasons.includes(episode.seasonNumber))) : null, longest: typical };
}

/** How the release's average file suits the preset. The review checks each file. */
function fitOf(release: string, size: number | null, scope: ReturnType<typeof claimed>, title: DetailedTitle, streaming: ReturnType<typeof streamingFor>, isAnime: boolean, input: Parameters<typeof isUnwantedFor>[1]): ReleaseFit {
  const names = [title.name, ...title.titleAliases];
  if (isUnwantedFor(release, input)) return "unwanted";
  if (!isAnime && !acceptsPlaybackLanguage(release, false, "english", title.name)) return "language";
  if (!size || !scope.minutes) return !isAnime && mayStartInAnotherLanguage(release, names) ? "mixed" : "unknown";
  const average = size * scope.longest / scope.minutes;
  const level = savedFileLevel(release, average, streaming, { mediaType: title.mediaType, individualFile: true, runtimeMinutes: scope.longest });
  if (!level) return "over";
  return !isAnime && mayStartInAnotherLanguage(release, names) ? "mixed" : level === "fallback" ? "low" : level;
}

export interface PreparedRelease {
  torrentId: number; hash: string; release: string; size: number | null; airlocked: boolean;
  files: Array<{ id: number; name: string; size: number | null; edition: Edition }>;
  /** The file for each aired episode it holds. `shared` files hold several episodes and start at the first. */
  matches: Array<{ key: number; season: number; episode: number; fileId: number; shared: boolean }>;
  /** The most likely file of a movie. */
  movieFile: number | null;
}

/** Adds a cached release to TorBox (or opens one already there) and matches its files. */
export async function prepareRelease(target: ActionTarget, source: { magnet: string } | { torrentId: number }, deps: ActionDependencies): Promise<PreparedRelease | { preparing: number | null }> {
  let id: number | null;
  if ("torrentId" in source) id = source.torrentId;
  else {
    const hash = magnetInfoHash(source.magnet);
    if (!hash) throw new SavedMediaError("Enter a valid magnet link.", 400);
    id = (await deps.torbox.listDownloads()).find(item => item.hash === hash)?.id ?? null;
    if (id === null) {
      if (!(await deps.torbox.cachedHashes([hash])).has(hash)) throw new SavedMediaError("TorBox does not have this release cached. Add it in TorBox first, then choose it from My TorBox.", 409);
      const job = await deps.torbox.createTorrent(`magnet:?xt=urn:btih:${hash}`, true);
      id = Number(job.jobId) || null;
    }
  }
  const download = id === null ? null : await deps.torbox.getDownload(id);
  if (!download) { if ("torrentId" in source) throw new SavedMediaError("This torrent is no longer in TorBox.", 404); return { preparing: id }; }
  const files = download.files.filter(isMainVideo);
  if (!download.ready || !download.hash || !files.length) return { preparing: download.id };
  const title = await detailedTitle(deps.tvdb, target), streaming = streamingFor(deps.preset ?? "balanced");
  const matches: PreparedRelease["matches"] = [];
  if (target.mediaType === "series") {
    const find = filesByEpisode(files);
    const order = { good: 3, larger: 2, fallback: 1, none: 0 };
    for (const episode of airedEpisodes(title, deps.today ?? today())) {
      const key = coverageKey(episode.seasonNumber, episode.episodeNumber), several = (name: string) => holdsSeveralEpisodes(name);
      const level = (file: (typeof files)[number]) => order[savedFileLevel(`${download.name} ${file.name}`, file.size, streaming, { mediaType: "series", individualFile: true, runtimeMinutes: episode.runtimeMinutes ?? title.runtime }) ?? "none"];
      const [file] = find(key).filter(item => matchesEpisodeFile(item.name, episode.seasonNumber, episode.episodeNumber, null, episode.name))
        .sort((a, b) => Number(several(a.name)) - Number(several(b.name)) || level(b) - level(a) || (b.size ?? 0) - (a.size ?? 0));
      if (file) matches.push({ key, season: episode.seasonNumber, episode: episode.episodeNumber, fileId: file.id, shared: several(file.name) });
    }
  }
  const likely = target.mediaType === "movie" ? (identifiedFiles(files, title).length ? identifiedFiles(files, title) : files.length === 1 ? files : []).sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0] : undefined;
  return { torrentId: download.id, hash: download.hash, release: download.name, size: download.size, airlocked: download.airlocked === true,
    files: files.map(file => ({ id: file.id, name: file.name, size: file.size, edition: detectEdition(file.name) })), matches, movieFile: likely?.id ?? null };
}

/** Reads one file's audio during review, and keeps the answer for when the link is saved. */
export async function checkFileAudio(target: ActionTarget, torrentId: number, fileId: number, deps: ActionDependencies): Promise<AudioCheck> {
  const [audio, download] = await Promise.all([audioOf(torrentId, fileId, deps), deps.torbox.getDownload(torrentId)]);
  const file = download?.files.find(item => item.id === fileId);
  if (download?.hash && file) await recordLinkAudio(deps.connection, target, download.hash, file.name, audio);
  return audio;
}
