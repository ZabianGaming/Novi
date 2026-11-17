import { TorBoxClient } from "../torbox/client.ts";
import { TvdbClient } from "../tvdb/client.ts";
import { searchConfiguredIndexers } from "../indexers/search.ts";
import { magnetInfoHash } from "./torrent-hash.ts";
import { matchesEpisodeFile } from "./episode-scope.ts";
import { detectEdition, isMainVideo, type Edition, type SavedMediaTarget } from "./saved-media-types.ts";
import { saveMediaBatch, SavedMediaError } from "./saved-media-store.ts";

const positiveId = (value: unknown) => Number.isSafeInteger(value) && Number(value) > 0;
export async function inspectSavedMediaTorrent(id: number, torbox = new TorBoxClient()) {
  const download = await torbox.getDownload(id);
  if (!download?.hash) throw new SavedMediaError("This TorBox torrent is unavailable.", 404);
  return { id: download.id, hash: download.hash, name: download.name, size: download.size, ready: download.ready,
    airlocked: download.airlocked === true, files: download.files.filter(isMainVideo).map(file => ({ id: file.id, name: file.name, size: file.size, edition: detectEdition(file.name) })) };
}

export async function searchManualMedia(target: SavedMediaTarget, edition: Edition, torbox = new TorBoxClient(), force = false) {
  const title = await new TvdbClient().getTitle(target.mediaType, target.tvdbId);
  const suffix = target.mediaType === "series" ? " Complete" : edition === "unknown" || edition === "theatrical" ? "" : ` ${edition.replaceAll("-", " ")}`;
  const response = await searchConfiguredIndexers(`${title.name}${target.mediaType === "movie" && title.year ? ` ${title.year}` : ""}${suffix}`, { imdbId: title.imdbId, mediaType: target.mediaType }, undefined, { force });
  const unique = new Map<string, { hash: string; magnet: string; name: string; size: number | null; edition: Edition; providerId: string }>();
  for (const result of response.results) {
    const hash = magnetInfoHash(result.sourceUrl ?? "");
    if (result.protocol !== "newznab" && hash && !unique.has(hash)) unique.set(hash, { hash, magnet: `magnet:?xt=urn:btih:${hash}`, name: result.title, size: result.size, edition: detectEdition(result.title), providerId: result.providerId });
  }
  const results = [...unique.values()].slice(0, 60);
  const cached = await torbox.cachedHashes(results.map(result => result.hash));
  const contributing = new Set(results.map(result => result.providerId));
  const timestamps = response.providers.filter(provider => contributing.has(provider.id) && provider.checkedAt != null).map(provider => provider.checkedAt!);
  return { results: results.map(result => ({ hash: result.hash, magnet: result.magnet, name: result.name, size: result.size, edition: result.edition, cached: cached.has(result.hash) })), providers: response.providers,
    oldestResultAt: timestamps.length ? Math.min(...timestamps) : null, staleResults: response.providers.some(provider => contributing.has(provider.id) && provider.cache === "stale"),
    temporaryCache: response.providers.some(provider => provider.cacheMode === "temporary"), failedProviders: response.providers.filter(provider => provider.status !== "ok").length };
}

/** Cached-only import is explicit and repeatable; no automatic uncached queueing. */
export async function importManualMagnet(magnet: string, torbox = new TorBoxClient()) {
  const hash = magnetInfoHash(magnet);
  if (!hash) throw new SavedMediaError("Enter a valid v1 BitTorrent magnet.", 400);
  const existing = (await torbox.listDownloads()).find(download => download.hash === hash);
  if (existing) return { torrentId: existing.id, ready: existing.ready, detail: "Using the existing TorBox torrent." };
  if (!(await torbox.cachedHashes([hash])).has(hash)) throw new SavedMediaError("This magnet is not currently cached. Only cached imports are supported here; add an uncached download in TorBox, then refresh the account list.", 409);
  const job = await torbox.createTorrent(`magnet:?xt=urn:btih:${hash}`, true);
  return { torrentId: positiveId(Number(job.jobId)) ? Number(job.jobId) : null, ready: false, detail: "TorBox accepted the cached import. Refresh the account list when preparation finishes." };
}

export async function suggestEpisodeMappings(target: SavedMediaTarget, torrentId: number) {
  const [title, torrent] = await Promise.all([new TvdbClient().getTitle(target.mediaType, target.tvdbId), inspectSavedMediaTorrent(torrentId)]);
  const episodes = title.seasons.flatMap(season => season.episodes).filter(episode => episode.aired && episode.aired <= new Date().toISOString().slice(0, 10))
    .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
  const mappings = episodes.map(episode => {
    const files = torrent.files.filter(file => matchesEpisodeFile(file.name, episode.seasonNumber, episode.episodeNumber, null));
    return { season: episode.seasonNumber, episode: episode.episodeNumber, name: episode.name, fileId: files.length === 1 ? files[0].id : null };
  });
  const uses = new Map<number, number>();
  for (const mapping of mappings) if (mapping.fileId !== null) uses.set(mapping.fileId, (uses.get(mapping.fileId) ?? 0) + 1);
  return { mappings: mappings.slice(0, 500).map(mapping => mapping.fileId !== null && uses.get(mapping.fileId)! > 1 ? { ...mapping, fileId: null } : mapping), totalEpisodes: mappings.length };
}

export async function saveManualMappings(target: SavedMediaTarget, input: { torrentId: number; edition: Edition; label: string; makeDefault: boolean; mappings: Array<{ fileId: number; season?: number; episode?: number }> }, torbox = new TorBoxClient()) {
  const download = await torbox.getDownload(input.torrentId);
  if (!download?.ready || !download.hash) throw new SavedMediaError("Wait for this torrent to finish preparing, then inspect its files again.", 409);
  const title = await new TvdbClient().getTitle(target.mediaType, target.tvdbId);
  const knownEpisodes = new Set(title.seasons.flatMap(season => season.episodes).map(episode => `${episode.seasonNumber}:${episode.episodeNumber}`));
  const used = new Set<string>();
  const usedFiles = new Set<number>();
  const versions = input.mappings.map(mapping => {
    const file = download.files.find(file => file.id === mapping.fileId && isMainVideo(file));
    const season = target.mediaType === "movie" ? 0 : mapping.season;
    const episode = target.mediaType === "movie" ? 0 : mapping.episode;
    const key = `${season}:${episode}`;
    if (!file || !Number.isInteger(season) || !Number.isInteger(episode) || target.mediaType === "series" && !knownEpisodes.has(key) || used.has(key) || usedFiles.has(mapping.fileId) || file.name.length > 2000) throw new SavedMediaError("Review the file mappings. Each movie or episode must have one valid video in this batch.", 400);
    used.add(key); usedFiles.add(mapping.fileId);
    return { media_type: target.mediaType, tvdb_id: target.tvdbId, season: season!, episode: episode!, edition: input.edition,
      label: input.label, file_path: file.name, file_size: Number.isSafeInteger(file.size) && file.size! > 0 ? file.size : null, torrent_id: download.id, file_id: file.id };
  });
  return saveMediaBatch({ hash: download.hash, magnet: `magnet:?xt=urn:btih:${download.hash}`, title: download.name.slice(0, 500), size: Number.isSafeInteger(download.size) && download.size! > 0 ? download.size : null }, versions, input.makeDefault);
}
