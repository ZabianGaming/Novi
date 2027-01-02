import type { searchConfiguredIndexers } from "../indexers/search.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../profiles/search-profiles.ts";
import { normalizeStreamingProfile, overSizeLimit, type StreamingProfile } from "../profiles/streaming-profile.ts";
import { PLAYBACK_QUALITY_PROFILES, playbackQualityId, type PlaybackQualityId } from "../profiles/playback-quality.ts";
import { englishAudio } from "../torbox/stream-audio.ts";
import type { TorBoxClient, TorBoxDownload } from "../torbox/client.ts";
import { scanTitle } from "../../Curator/torrent-curation-scan.mjs";
import { recordAddedTorrent } from "./added-torrents.ts";
import { holdsSeveralEpisodes } from "./episode-scope.ts";
import { airedEpisodes, canKeep, coverageKey, identifiedFiles, linkProblem, problemSeverity, type LinkFile, type LinkProblem } from "./link-problems.ts";
import { episodeFiles, playingProblem, today, type ReviewDependencies } from "./link-review.ts";
import { mainVideoFiles, packEpisodeCoverage } from "./pack-consolidation.ts";
import { notLowerResolution, packScope, type CoveredEpisode } from "./pack-coverage.ts";
import { mayStartInAnotherLanguage } from "./release-language.ts";
import { isUnwantedFor, rankEligibleReleases } from "./release-selection.ts";
import { editSavedMedia, SavedMediaError, setSavedMediaDefault } from "./saved-media-store.ts";
import { isMainVideo, type Edition } from "./saved-media-types.ts";
import { changeTitleLinks, detailedTitle, keepLinkProblem, playingLink, readTitleLinks, recordLinkAudio, titleKeys,
  type AudioCheck, type DetailedTitle, type LinkChange, type LinkTarget, type ManualRow, type NewPick, type PlayingLink, type TitleLinks } from "./title-links.ts";
import { magnetInfoHash } from "./torrent-hash.ts";

/**
 * What the owner can do to a title's saved links. Each action is one request
 * with at most one indexer search, so it fits hosted limits; the page repeats
 * them for longer jobs. The Curator's local service answers the same requests.
 */
export interface ActionDependencies extends ReviewDependencies {
  torbox: Pick<TorBoxClient, "cachedFiles" | "cachedHashes" | "listDownloads" | "createTorrent" | "getDownload" | "audioTracks">;
  search: typeof searchConfiguredIndexers;
  /** The size preset new links are judged by. An existing link keeps its own. */
  preset?: PlaybackQualityId;
}
/** One episode, some seasons, or one movie version: "automatic" or a saved version's id. */
export interface ActionTarget extends LinkTarget { seasons?: number[]; episode?: number; version?: string }
export type FindResult = { status: "saved"; changeId: string | null; release: string; keys: number[] } | { status: "kept" | "none" | "busy" | "blocked"; changeId?: string | null };

/** Releases checked for files per search: two TorBox requests. */
const PACK_CANDIDATES = 20;
/** A pack no better than the current one by this much is not worth the change. */
const WORTH_CHANGING = 1.03;
const invalid = (message: string, status = 400) => new SavedMediaError(message, status);
export const streamingFor = (preset: string): StreamingProfile => {
  const profile = PLAYBACK_QUALITY_PROFILES.find(entry => entry.id === playbackQualityId(preset)) ?? PLAYBACK_QUALITY_PROFILES[1];
  return { ...normalizeStreamingProfile(null), preset: profile.id, gbPerHour: profile.gbPerHour };
};

interface Loaded { title: DetailedTitle; links: TitleLinks; keys: number[]; playing: Map<number, PlayingLink | null>; asOf: string }
async function load(target: ActionTarget, deps: ActionDependencies): Promise<Loaded> {
  const asOf = deps.today ?? today();
  const [links, title] = await Promise.all([readTitleLinks(deps.connection, target), detailedTitle(deps.tvdb, target)]);
  let keys: number[];
  if (target.mediaType === "movie") keys = [0];
  else if (target.episode != null) {
    if (target.seasons?.length !== 1) throw invalid("Choose one season for this episode.");
    const key = coverageKey(target.seasons[0], target.episode);
    keys = titleKeys(title, asOf, target.seasons).filter(aired => aired === key);
  } else keys = titleKeys(title, asOf, target.seasons);
  if (!keys.length) throw invalid("This episode or season has not aired yet.", 422);
  const version = target.version;
  const chosen = (key: number): PlayingLink | null => {
    if (target.mediaType === "series" || !version) return playingLink(links, key);
    if (version === "automatic") return links.picks[0] ? { source: "automatic", row: links.picks[0] } : null;
    const row = links.manual.find(item => item.id === version);
    if (!row) throw invalid("This saved version no longer exists. Reload this title.", 409);
    return { source: "manual", row };
  };
  return { title, links, keys, playing: new Map(keys.map(key => [key, chosen(key)])), asOf };
}
const distinct = (loaded: Loaded) => new Map([...loaded.playing.values()].flatMap(link => link ? [[`${link.source}:${link.row.hash}`, link] as const] : []));
/** What to clear so that the current link of these keys is gone, without touching another movie version. */
const clearing = (target: ActionTarget, loaded: Loaded): Pick<LinkChange, "clear" | "versions"> => {
  if (target.mediaType === "series") return { clear: ["automatic", "manual"] };
  const link = loaded.playing.get(0);
  // A movie keeps one automatic link, so a new one always takes its place.
  return { clear: ["automatic"], ...(link?.source === "manual" ? { versions: [link.row.id] } : {}) };
};

/**
 * Looks for a better link and saves it. A season gets a pack; its remaining
 * episodes are then asked for one at a time. `wide` searches for packs of the
 * whole show. With `reason`, the current copy is reported: it is blocked for
 * these keys and goes even when nothing replaces it.
 */
export async function findBetterLink(target: ActionTarget, deps: ActionDependencies, { wide = false, reason }: { wide?: boolean; reason?: string } = {}): Promise<FindResult> {
  const loaded = await load(target, deps), { links, title, keys } = loaded;
  const current = distinct(loaded);
  const single = target.mediaType === "movie" || target.episode != null;
  if (reason && current.size !== 1) throw invalid(current.size ? "These episodes use separate links. Open the one with the problem and report it there." : "There is no link to report.", 409);
  const [only] = current.values();
  if (target.mediaType === "movie" && only?.source === "manual" && !["unknown", "theatrical"].includes(only.row.edition) && !reason) {
    throw invalid("Choose another copy yourself to keep this edition.", 422);
  }
  // A link chosen by hand gives way only when it is the one being changed.
  const direct = single || reason !== undefined || current.size === 1 && only.source === "manual";
  const open = direct ? keys : keys.filter(key => loaded.playing.get(key)?.source !== "manual");
  if (!open.length) return { status: "kept" };
  const excluded = new Set([...links.blocked.filter(row => target.mediaType === "movie" || row.coverage.some(key => open.includes(key))).map(row => row.hash),
    ...(single || reason ? [...current.values()].map(link => link.row.hash) : [])]);
  const hashes = [...new Set(open.flatMap(key => { const link = loaded.playing.get(key); return link?.source === "automatic" ? [link.row.hash] : []; }))];
  const files = hashes.length && !reason ? await deps.torbox.cachedFiles(hashes, true) : new Map<string, LinkFile[]>();
  const filesOf = episodeFiles(files);
  const before = new Map(open.map(key => {
    const link = loaded.playing.get(key);
    return [key, link ? playingProblem(link, key, title, filesOf(link.row.hash, key), links.status) : "none"] as const;
  }));
  const preset = [...current.values()].find(link => link.source === "automatic")?.row as { preset?: string } | undefined;
  const context = { ...loaded, open, before, files, excluded, preset: playbackQualityId(preset?.preset) ?? deps.preset ?? "balanced", reported: reason !== undefined };
  const found = single ? await findSingle(context, deps) : await findPack(context, deps, target.seasons ?? [...new Set(keys.map(key => Math.floor(key / 10000)))], wide);
  const pick = "pick" in found ? found.pick : null;
  if (!pick && !reason) return { status: found.busy ? "busy" : current.size ? "kept" : "none" };
  const covered = pick ? target.mediaType === "movie" ? [0] : pick.coverage : [];
  const changeId = await changeTitleLinks(deps.connection, target, links.revision, {
    keys: reason ? keys : covered, ...(direct ? clearing(target, loaded) : { clear: ["automatic"] }), ...(pick ? { picks: [pick] } : {}),
    ...(reason ? { block: [{ hash: only.row.hash, title: only.row.title, reason }] } : {}),
  });
  return pick ? { status: "saved", changeId, release: pick.title, keys: covered } : { status: "blocked", changeId };
}

interface FindContext extends Loaded { open: number[]; before: Map<number, LinkProblem | null>; files: Map<string, LinkFile[]>; excluded: Set<string>; preset: PlaybackQualityId; reported: boolean }
type Found = { pick: NewPick | null; busy: boolean };
const busy = (providers: ReadonlyArray<{ status: string }>) => providers.filter(provider => provider.status === "failed").length * 2 >= Math.max(1, providers.length);

/** The best cached release for one episode or movie, by the Curator's own scan. */
async function findSingle({ title, asOf, open: [key], before, excluded, preset, playing, reported }: FindContext, deps: ActionDependencies): Promise<Found> {
  const wanted = key ? { ...title, seasons: title.seasons.map(season => ({ ...season, episodes: season.episodes.filter(episode => coverageKey(episode.seasonNumber, episode.episodeNumber) === key) })) } : title;
  const scan = await scanTitle(wanted, { preset, asOf, cachedOnly: true, ...(key ? { onlyScope: key } : {}),
    search: async (query: string, context: object) => {
      const response = await deps.search(query, context);
      return { ...response, results: response.results.filter(item => !excluded.has(magnetInfoHash(item.sourceUrl ?? "") ?? "")) };
    },
    cachedFiles: (hashes: string[], files: boolean) => deps.torbox.cachedFiles(hashes.slice(0, 60), files) });
  const [pick] = scan.selections as Array<{ hash: string; magnet: string; title: string; size: number | null; score: number }>;
  const unsure = Boolean(scan.incomplete);
  if (!pick) return { pick: null, busy: unsure };
  const coverage = key ? [key] : [];
  const after = linkProblem({ coverage: key ? [key] : [0], preset }, pick.title, (await deps.torbox.cachedFiles([pick.hash], true)).get(pick.hash), wanted);
  const was = before.get(key) ?? null, current = playing.get(key);
  const better = after !== "over" && problemSeverity(after) < (reported ? 4 : was === null ? 1 : problemSeverity(was))
    && !(!reported && was === null && current?.source === "automatic" && pick.score <= current.row.score);
  return better ? { busy: unsure, pick: { hash: pick.hash, magnet: pick.magnet, title: pick.title, size: whole(pick.size), preset, score: pick.score, coverage } } : { pick: null, busy: unsure };
}
const whole = (size: number | null) => size && Number.isFinite(size) && size >= 1 ? Math.round(size) : null;

/** The cached pack that fixes the most episodes of the seasons, judged file by file. */
async function findPack({ title, links, asOf, open, before, files, excluded, preset, playing, reported }: FindContext, deps: ActionDependencies, seasons: number[], wide: boolean): Promise<Found> {
  const name = title.name.replace(/\s*\((\d{4})\)\s*$/, " $1"), season = seasons.length === 1 ? seasons[0] : null;
  const query = wide || season === null ? /^ended$/i.test(title.status ?? "") ? `${name} complete` : name : `${name} S${String(season).padStart(2, "0")}`;
  const isAnime = title.genres.some(genre => genre.toLowerCase() === "anime"), streaming = streamingFor(preset);
  const input = { title: title.name, titleAliases: title.titleAliases, year: title.year, imdbId: title.imdbId, mediaType: "series" as const, isAnime, query, season, episode: null, cachedPackSearch: true };
  const response = await deps.search(query, { imdbId: title.imdbId, mediaType: "series", ...(season !== null && !wide ? { season } : {}) });
  const ranked = rankEligibleReleases(response.results, input, { ...BUILT_IN_SEARCH_PROFILES[1], streaming });
  const releases = new Map<string, { magnet: string; title: string; size: number | null }>();
  for (const item of ranked) {
    const hash = magnetInfoHash(item.sourceUrl ?? "");
    // Single episodes would use up the places packs need.
    if (hash && !excluded.has(hash) && packScope(item.title).kind !== "episode" && !isUnwantedFor(item.title, input) && releases.size < PACK_CANDIDATES && !releases.has(hash)) releases.set(hash, { magnet: item.sourceUrl!, title: item.title, size: item.size });
  }
  const unsure = busy(response.providers);
  if (!releases.size) return { pick: null, busy: unsure };
  const wantedEpisodes = airedEpisodes(title, asOf).filter(episode => seasons.includes(episode.seasonNumber))
    .map(episode => ({ season: episode.seasonNumber, episode: episode.episodeNumber, runtimeMinutes: episode.runtimeMinutes ?? title.runtime }));
  const coverageOf = (release: string, listed: readonly LinkFile[]) => packEpisodeCoverage({ title: title.name, titleAliases: title.titleAliases, isAnime }, release,
    mainVideoFiles(listed.map((file, id) => ({ id, name: file.name, size: file.size }))), wantedEpisodes, streaming);
  const entryKey = (entry: CoveredEpisode) => coverageKey(entry.season, entry.episode);
  const cached = await deps.torbox.cachedFiles([...releases.keys()], true);
  const candidates = [...cached].flatMap(([hash, listed]) => {
    const release = releases.get(hash);
    if (!release) return [];
    const entries = coverageOf(release.title, listed).filter(entry => {
      const key = entryKey(entry), link = playing.get(key);
      if (!open.includes(key) || link?.row.hash === hash) return false;
      // A working link is never swapped for a lower resolution.
      return reported || before.get(key) !== null || !link || notLowerResolution(`${release.title} ${entry.file.name}`, link.row.title);
    });
    const keys = entries.map(entryKey), replaced = new Set(keys.flatMap(key => playing.get(key)?.row.hash ?? []));
    // Leaving part of a working pack behind would only add links.
    const splits = !reported && [...replaced].some(old => open.some(key => playing.get(key)?.row.hash === old && !keys.includes(key) && before.get(key) === null) && keys.filter(key => playing.get(key)?.row.hash === old).length > 1);
    // A copy that may not start in English replaces only links that are no better.
    const mixed = !isAnime && mayStartInAnotherLanguage(release.title, [title.name, ...title.titleAliases]);
    if (mixed && !reported && keys.some(key => problemSeverity(before.get(key) ?? null) < problemSeverity("mixed"))) return [];
    const fixed = keys.filter(key => before.get(key) !== null).length;
    const fit = entries.reduce((sum, entry) => sum + entry.fit, 0) / Math.max(1, entries.length);
    // The files' own total: some indexers report one file's size for a whole pack.
    const total = listed.reduce((sum, file) => sum + (file.size ?? 0), 0);
    return keys.length < 2 || splits && !fixed ? [] : [{ hash, release: { ...release, size: total || release.size }, keys, fixed, fewer: replaced.size > 1, replaced, mixed, fit }];
  });
  candidates.sort((a, b) => Number(a.mixed) - Number(b.mixed) || b.fixed - a.fixed || b.keys.length - a.keys.length || b.fit - a.fit);
  const best = candidates.find(candidate => {
    if (reported || candidate.fixed || candidate.fewer) return true;
    const [old] = candidate.replaced, link = [...playing.values()].find(item => item?.row.hash === old);
    if (!link || link.source === "manual") return false;
    const now = coverageOf(link.row.title, files.get(old) ?? []).filter(entry => candidate.keys.includes(entryKey(entry)));
    return candidate.fit > now.reduce((sum, entry) => sum + entry.fit, 0) / Math.max(1, now.length) * WORTH_CHANGING;
  });
  if (!best) return { pick: null, busy: unsure };
  const everything = titleKeys(title, asOf);
  return { busy: unsure, pick: { hash: best.hash, ...best.release, size: whole(best.release.size), preset, score: Math.max(0, best.fit) + 60, coverage: best.keys.sort((a, b) => a - b),
    whole: everything.length === best.keys.length && new Set(everything.map(key => Math.floor(key / 10000))).size > 1 && !links.manual.length } };
}

/** Removes the links of an episode, season or movie version. Novi searches at the next play. */
export async function removeLinks(target: ActionTarget, deps: ActionDependencies) {
  const loaded = await load(target, deps), link = loaded.playing.get(0);
  // Removing one movie version leaves the others, the automatic link included.
  const cleared = link?.source === "manual" ? { versions: [link.row.id] } : clearing(target, loaded);
  return { changeId: await changeTitleLinks(deps.connection, target, loaded.links.revision, { keys: loaded.keys, ...cleared }) };
}

/** Turns links chosen by hand into automatic ones, which rechecks may improve. */
export async function letNoviManage(target: ActionTarget, deps: ActionDependencies) {
  const loaded = await load(target, deps);
  const groups = new Map<string, { row: ManualRow; coverage: number[] }>();
  for (const [key, link] of loaded.playing) {
    if (link?.source !== "manual") continue;
    const group = groups.get(link.row.hash) ?? { row: link.row, coverage: [] };
    group.coverage.push(key); groups.set(link.row.hash, group);
  }
  if (!groups.size) throw invalid("Novi already manages this link.", 409);
  if (target.mediaType === "movie" && [...groups.values()].some(({ row }) => !["unknown", "theatrical"].includes(row.edition))) throw invalid("Novi manages only the standard edition.", 422);
  const keys = [...groups.values()].flatMap(group => group.coverage);
  const movie = target.mediaType === "movie";
  return { changeId: await changeTitleLinks(deps.connection, target, loaded.links.revision, {
    keys, clear: ["automatic", ...(movie ? [] : ["manual" as const])], ...(movie ? { versions: [[...groups.values()][0].row.id] } : {}),
    picks: [...groups.values()].map(({ row, coverage }) => ({ hash: row.hash, magnet: row.magnet, title: row.title, size: row.size, preset: deps.preset ?? "balanced",
      // No score: the next recheck may replace it with anything that fits.
      score: 0, coverage: movie ? [] : coverage })),
  }) };
}

/** Removes one of several links saved by hand for the same episode. */
export async function removeVersion(target: LinkTarget, deps: Pick<ActionDependencies, "connection">, id: string) {
  const links = await readTitleLinks(deps.connection, target), row = links.manual.find(item => item.id === id);
  if (!row) throw invalid("This saved version no longer exists. Reload this title.", 409);
  return { changeId: await changeTitleLinks(deps.connection, target, links.revision, { keys: [coverageKey(row.season, row.episode)], versions: [id] }) };
}

/** Corrects which cut of a movie a saved version is. The default is stored with its edition, so it is set again. */
export async function setVersionEdition(target: LinkTarget, deps: Pick<ActionDependencies, "connection">, id: string, edition: Edition) {
  const links = await readTitleLinks(deps.connection, target), row = links.manual.find(item => item.id === id);
  if (!row) throw invalid("This saved version no longer exists. Reload this title.", 409);
  await editSavedMedia(target, id, row.label, edition);
  if (links.preference?.default_version_id === id) await setSavedMediaDefault(target, null, id);
  return { edition };
}

export async function keepProblem(target: ActionTarget, deps: Pick<ActionDependencies, "connection">, hash: string, problem: LinkProblem, keep: boolean) {
  if (!canKeep(problem)) throw invalid("This problem needs another link.");
  await keepLinkProblem(deps.connection, target, hash, problem, keep);
}

/** Lets Novi and the Curator pick a blocked release again, for some episodes or all of them. */
export async function unblockRelease(target: LinkTarget, deps: Pick<ActionDependencies, "connection">, hash: string, keys?: number[]) {
  const links = await readTitleLinks(deps.connection, target), blocked = links.blocked.find(row => row.hash === hash);
  if (!blocked) throw invalid("This release is no longer blocked.", 409);
  return { changeId: await changeTitleLinks(deps.connection, target, links.revision, { keys: target.mediaType === "movie" ? [0] : keys ?? blocked.coverage, unblock: [hash] }) };
}

export type AudioResult = { status: "checked"; audio: AudioCheck; file: string } | { status: "preparing" };
/** Lists the audio of the link's file, or of one episode as a sample of a pack. Adds the release to TorBox when it is not there. */
export async function checkAudio(target: ActionTarget, deps: ActionDependencies): Promise<AudioResult> {
  const loaded = await load(target, deps);
  const [key, link] = [...loaded.playing].find(([, item]) => item) ?? [];
  if (key === undefined || !link) throw invalid("There is no link to check.", 409);
  let download: TorBoxDownload | null | undefined;
  if (link.source === "manual") download = await deps.torbox.getDownload(link.row.torrent_id);
  download ??= (await deps.torbox.listDownloads()).find(item => item.hash === link.row.hash);
  if (!download) {
    const job = await deps.torbox.createTorrent(link.row.magnet, true);
    await recordAddedTorrent(job, { hash: link.row.hash }, "curated");
    download = job.jobId ? await deps.torbox.getDownload(Number(job.jobId)) : null;
  }
  if (!download?.ready || download.hash !== link.row.hash) return { status: "preparing" };
  const episode = airedEpisodes(loaded.title, loaded.asOf).find(item => coverageKey(item.seasonNumber, item.episodeNumber) === key);
  const file = link.source === "manual" ? download.files.find(item => item.name === link.row.file_path) : identifiedFiles(download.files, loaded.title, episode)[0];
  if (!file) throw invalid("No file in this release matches the title.", 409);
  const audio = await audioOf(download.id, file.id, deps);
  await recordLinkAudio(deps.connection, target, link.row.hash, file.name, audio);
  return { status: "checked", audio, file: file.name };
}

/** One file's audio languages, as TorBox reads them. */
export async function audioOf(torrentId: number, fileId: number, deps: Pick<ActionDependencies, "torbox">): Promise<AudioCheck> {
  const tracks = await deps.torbox.audioTracks(torrentId, fileId);
  const languages = tracks.map(track => typeof track.language === "string" ? track.language.trim().toLowerCase().slice(0, 20) : "").map(language => language || "und").slice(0, 40);
  const { missing } = englishAudio(tracks);
  return { languages, english: missing ? false : languages.some(language => /^en/.test(language)) ? true : null };
}

export interface ChosenFiles { torrentId: number; edition: Edition; makeDefault: boolean; replace?: string; mappings: Array<{ fileId: number; season?: number; episode?: number }> }
/**
 * Saves files the owner picked. They replace the current choice for those
 * episodes, or the movie version named by `replace`, and searches leave them
 * alone. Files over the preset's size limit are refused.
 */
export async function saveChosenFiles(target: LinkTarget, input: ChosenFiles, deps: ActionDependencies) {
  const download = await deps.torbox.getDownload(input.torrentId);
  if (!download?.ready || !download.hash) throw invalid("Wait for this torrent to finish preparing, then check its files again.", 409);
  const { hash } = download, [links, title] = await Promise.all([readTitleLinks(deps.connection, target), detailedTitle(deps.tvdb, target)]);
  const movie = target.mediaType === "movie", streaming = streamingFor(deps.preset ?? "balanced");
  const episodes = new Map(title.seasons.flatMap(season => season.episodes).map(episode => [coverageKey(episode.seasonNumber, episode.episodeNumber), episode]));
  const keys = new Set<number>(), fileUses = new Map<number, number>();
  for (const mapping of input.mappings) fileUses.set(mapping.fileId, (fileUses.get(mapping.fileId) ?? 0) + 1);
  const versions = input.mappings.map(mapping => {
    const key = movie ? 0 : coverageKey(mapping.season ?? 0, mapping.episode ?? 0), episode = episodes.get(key);
    const file = download.files.find(item => item.id === mapping.fileId && isMainVideo(item));
    const shared = (fileUses.get(mapping.fileId) ?? 0) > 1;
    if (!file || file.name.length > 2000 || keys.has(key) || !movie && !episode || shared && !holdsSeveralEpisodes(file.name)) {
      throw invalid("Review the files. Each movie or episode needs one video of its own.");
    }
    keys.add(key);
    const minutes = movie ? title.runtime : input.mappings.filter(item => item.fileId === mapping.fileId)
      .reduce((sum, item) => sum + (episodes.get(coverageKey(item.season ?? 0, item.episode ?? 0))?.runtimeMinutes || title.runtime || 45), 0);
    if (overSizeLimit(`${download.name} ${file.name}`, file.size, streaming, { mediaType: target.mediaType, individualFile: true, runtimeMinutes: minutes })) {
      throw invalid(`${file.name.split(/[\\/]/).at(-1)} is over the size limit for this preset. Choose a smaller copy.`, 422);
    }
    return { media_type: target.mediaType, tvdb_id: target.tvdbId, season: movie ? 0 : mapping.season!, episode: movie ? 0 : mapping.episode!, edition: movie ? input.edition : "unknown",
      label: download.name.slice(0, 120), file_path: file.name, file_size: whole(file.size), torrent_id: download.id, file_id: file.id };
  });
  if (!versions.length) throw invalid("Choose at least one file to save.");
  const replaced = movie && input.replace && input.replace !== "automatic" ? [input.replace] : [];
  const changeId = await changeTitleLinks(deps.connection, target, links.revision, {
    keys: [...keys], ...(movie ? { versions: replaced, ...(input.replace === "automatic" ? { clear: ["automatic"] } : {}) } : { clear: ["manual"] }),
    manual: { source: { hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: download.name.slice(0, 500), size: whole(download.size) }, versions, default: movie && input.makeDefault },
    unblock: [hash],
  });
  return { changeId, keys: [...keys] };
}
