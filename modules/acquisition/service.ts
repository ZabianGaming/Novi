import { serverStoreConfigured } from "../deployment/server-store.ts";
import { explainEmptySearch } from "./search-availability.ts";
import type { SearchProviderStatus } from "../indexers/search.ts";
import { directFormatAllowed, videoCodecHint } from "./direct-format";
import { playbackDeviceKey, successfulVersions } from "./version-success.ts";
import type { DeviceProfile } from "../devices/types";
import { acceptsDynamicRange, dynamicRangeFileHint, type HdrContext } from "../profiles/dynamic-range.ts";
import { IndexerClient, IndexerClientError } from "../indexers/client";
import { resolveIndexerConfigurations } from "../indexers/store";
import { ACCOUNT_LISTING_REUSE_MS, TorBoxClient, TorBoxClientError, type TorBoxDownload, type TorBoxFile } from "../torbox/client";
import { resolveNativeSource } from "../indexers/native";
import { candidateScore, isBrowserCompatibleName } from "./playback-profile";
import type { NormalizedIndexerResult } from "../indexers/types";
import { acceptableSeasonPackFile, normalizeStreamingProfile, nearStreamingTarget, streamingFit, STREAMING_PRESETS, type StreamingContext, type StreamingProfile } from "../profiles/streaming-profile";
import { downloadCompatibilityHint } from "../downloads/compatibility.ts";
import { loadPlaybackSettings } from "../playback/settings.ts";
import { BUILT_IN_SEARCH_PROFILES, resolveSearchProfile, getPlaybackQuality, type SearchProfile } from "../profiles/search-profiles";
import { absoluteEpisodePatterns, animeAudioTier } from "./anime.ts";
import { hasPlausibleMediaIntent } from "./release-match";
import { evaluateReleaseIdentity, parseReleaseIdentity } from "./release-identity";
import { acceptsPlaybackLanguage } from "./release-language";
import { rankEligibleReleases } from "./release-selection";
import { findCachedRelease, type TorrentSource } from "./cache-priority";
import { searchWatchReleases } from "./prepared-search";
import { aliasSearchQuery, englishTitleAliases } from "./title-aliases.ts";
import { TvdbClient } from "../tvdb/client";
import type { WatchProgress } from "./watch-progress.ts";
import { completeSeriesTitle, hasEpisodeLabel, matchesEpisodeFile } from "./episode-scope.ts";
import { readVersions, saveVersions, versionAccountScope, versionItemKey, type VersionCandidate } from "./version-store";
import { PreparationCache } from "./preparation-cache";
import { sourceRecord } from "../media-sources/cloud-store";
import { magnetInfoHash, torrentInfoHash } from "./torrent-hash.ts";
import { lookupCuratedTorrent, promoteCuratedTorrent, publishPreparedSeasonPack, replacedCuratedHashes, type CuratedTorrent } from "./curated-torrents.ts";
import { readTorBoxFileReference, rememberTorBoxFile, writeTorBoxFileReferences } from "./torbox-file-references.ts";
import { markSupersededTorrents, recordAddedTorrent } from "./added-torrents.ts";
import { listSavedMedia, SavedMediaError } from "./saved-media-store.ts";
import { editionMatches, fileEditionMatches, mappedFile, type Edition, type SavedMediaVersion } from "./saved-media-types.ts";

/** `serverPlaybackSettings` (set by the route, never from a request body), `qualityProfile` and `versionRows` are read once by playbackSelection and reused for the rest of the request. */
export interface AcquisitionInput extends HdrContext { serverPlaybackSettings?: { preferConservativeFormats: boolean }; qualityProfile?: SearchProfile; versionRows?: Awaited<ReturnType<typeof readVersions>>; savedVersionId?: string; preferredVersionId?: string; preferredSourceHash?: string; edition?: Edition; requestedEdition?: Edition | null; manualVersions?: SavedMediaVersion[]; manualLibraryVersions?: SavedMediaVersion[]; successfulVersionHashes?: string[]; rejectedVersionHashes?: string[]; skipSavedVersions?: boolean; providerStreaming?: boolean; episodeName?: string | null; preferConservativeFormats?: boolean; download?: boolean; directOnly?: boolean; deviceProfile?: DeviceProfile; devicePlatform?: string | null; qualityWeights?: StreamingContext["qualityWeights"]; preferSdr?: boolean; deviceId?: string; excludedSources?: string[]; excludedFileSizes?: number[]; runtimeMinutes?: number | null; episodeRuntimes?: Readonly<Record<number, number>>; seasonEpisodeCount?: number | null; streamingProfile?: StreamingProfile; tvdbId: number; mediaType: "series" | "movie"; title: string; titleAliases?: string[]; year: string | null; imdbId?: string | null; season?: number | null; episode?: number | null; absoluteEpisode?: number | null; isAnime?: boolean; minimumAudioTier?: number; preferCompatible?: boolean; scope: string; query: string; userId?: string | null; }
export interface WatchState { providerName?: string; releaseTitle?: string; rejectedSource?: string; state: "ready" | "preparing" | "missing" | "incompatible"; streamHref?: string; jobId?: string | null; progress?: number; detail: string; }

export class AcquisitionError extends Error {
  /** retryAfter: seconds the viewer should wait before trying again, when known. */
  constructor(message: string, readonly status: number, readonly code: string, readonly retryAfter?: number) { super(message); this.name = "AcquisitionError"; }
}

export async function rejectWatchVersion(input: AcquisitionInput, id: string) {
  const item = versionItemKey(input), scope = await versionAccountScope();
  const source = await sourceRecord(id);
  if (!item || !scope || !source || source.item_id !== item || source.provider !== "torbox") throw new AcquisitionError("This version does not belong to the requested title.", 403, "invalid_version");
  const remote = /^(\d+):(\d+)$/.exec(source.provider_key);
  const download = remote && await new TorBoxClient().getDownload(Number(remote[1]));
  if (!download?.hash || !download.files.some(file => file.id === Number(remote![2]))) throw new AcquisitionError("The current TorBox version is unavailable. Try again.", 409, "version_unavailable");
  await saveVersions(scope, item, [], download.hash);
}

export async function startWatch(input: AcquisitionInput, report: WatchProgress = () => {}, options: {
  nextEpisode?: boolean; currentTorrentId?: number; deadline?: number; seasonEpisodes?: readonly number[];
} = {}): Promise<WatchState> {
  const client = new TorBoxClient();
  input=await playbackSelection(input, client);
  const manual = await inspectManualVersion(input, client);
  if (manual) return manual;
  report("account");
  const saved = await inspectSavedTorBoxFile(input, client);
  const seasonEpisodes = options.nextEpisode && input.season && options.seasonEpisodes &&
    options.seasonEpisodes.length >= 2 && options.seasonEpisodes.length <= 40 ? options.seasonEpisodes : null;
  if (saved && !seasonEpisodes) return saved;
  let currentPackCopy: WatchState | null = null;
  if (options.currentTorrentId) {
    const currentTorrent = await client.getDownload(options.currentTorrentId).catch(() => null);
    if (currentTorrent?.ready) {
      const next = inspectDownloads([currentTorrent], input, String(currentTorrent.id));
      if (next.state === "ready") {
        if (!seasonEpisodes) return rememberReadyTorBoxFile(input, next, [currentTorrent]);
        if (verifiedSeasonFiles(currentTorrent, input, seasonEpisodes)) {
          const pack = await prepareSeasonPack(client, input, [currentTorrent], seasonEpisodes, report, options.deadline).catch(() => null);
          if (pack) return pack;
        }
        currentPackCopy = next;
      }
    }
  }
  const account = await inspectAccountDownloads(client, input);
  const { downloads, current } = account;
  input = account.input;
  if (seasonEpisodes && !input.savedVersionId && !input.download) {
    const pack = await prepareSeasonPack(client, input, downloads, seasonEpisodes, report, options.deadline).catch(() => null);
    if (pack) return pack;
  }
  if (saved) return saved;
  if (currentPackCopy) return currentPackCopy;
  // Size/quality targets rank existing copies; they must not hide a playable
  // file and trigger a second discovery pass before playback can start.
  if (current.state === "ready") return rememberReadyTorBoxFile(input, current, downloads);
  if (options.nextEpisode && current.state === "preparing") return current;
  if (options.deadline && Date.now() >= options.deadline) return current;
  const pick = await lookupCuratedTorrent(input, normalizeStreamingProfile(input.streamingProfile).preset);
  const curated = pick && await startCuratedWatch(client, pick, input, downloads, report, options.deadline);
  if (curated && pick) return checkSubmittedFile(client, input, curated, pick.hash, options.deadline);
  if (current.state === "preparing") {
    try {
      const cached = await submitBestTorrent(client, input, true, downloads, { selected: true, report, verifyFiles: !input.download });
      return checkSubmittedFile(client, input, { state: "preparing", jobId: cached.jobId, detail: cached.detail }, cached.sourceHash);
    } catch { return current; /* Keep existing work if cache/search is unavailable. */ }
  }
  try {
    const submitted = await submitBestTorrent(client, input, false, downloads, {
      selected: true, report, curated: pick ?? undefined, broaden: !input.download, verifyFiles: !input.download,
      seasonPackChecked: Boolean(seasonEpisodes), ...options,
    });
    const state: WatchState = { state: "preparing", detail: submitted.detail, jobId: submitted.jobId, providerName: submitted.candidate.providerName, releaseTitle: submitted.candidate.title };
    return options.nextEpisode || submitted.useCache ? checkSubmittedFile(client, input, state, submitted.sourceHash, options.deadline) : state;
  } catch (error) {
    if (input.preferCompatible) {
      const existing = inspectDownloads(downloads, input);
      if (existing.state === "ready") return existing;
    }
    throw error;
  }
}

/** Check coverage by distinct, explicitly numbered files, each acceptable for the
 * profile. A season label or a file count alone proves nothing. */
function verifiedSeasonFiles(download: TorBoxDownload, input: AcquisitionInput, episodes: readonly number[]) {
  if (!input.season || !download.ready || !download.hash || input.rejectedVersionHashes?.includes(download.hash)) return null;
  const profile = normalizeStreamingProfile(input.streamingProfile);
  const ids = new Set<number>();
  const files: Array<{ episode: number; file: TorBoxFile }> = [];
  for (const episode of episodes) {
    const selection = packEpisodeInput(input, episode);
    const file = selectMediaFile(download, input.season, episode, null, selection);
    if (!file || ids.has(file.id) || !matchesEpisodeFile(file.name, input.season, episode) ||
      !acceptableSeasonPackFile(`${download.name} ${file.name}`, file.size, profile, {
        ...selection, individualFile: true, dynamicRange: dynamicRangeFileHint(download.name, file.name),
      })) return null;
    const name = movieBasename(file.name);
    const identity = parseReleaseIdentity(name);
    if (identity.mediaType === "series" && identity.normalizedTitle && !evaluateReleaseIdentity(name, { ...selection, year: null }).accepted) return null;
    ids.add(file.id);
    files.push({ episode, file });
  }
  return files.some(entry => entry.episode === input.episode) ? files : null;
}

/** One episode of a season pack, sized against that episode's own runtime: a
 * long finale must not be judged by the next episode's length. */
function packEpisodeInput(input: AcquisitionInput, episode: number): AcquisitionInput {
  return { ...input, episode, episodeName: null, absoluteEpisode: null, runtimeMinutes: input.episodeRuntimes?.[episode] ?? input.runtimeMinutes };
}

async function prepareSeasonPack(client: TorBoxClient, input: AcquisitionInput, downloads: TorBoxDownload[],
  episodes: readonly number[], report: WatchProgress, deadline?: number): Promise<WatchState | null> {
  if (deadline && deadline - Date.now() < 4500) return null;
  const season = input.season!;
  const preset = normalizeStreamingProfile(input.streamingProfile).preset;
  async function finalizePack(download: TorBoxDownload, magnet: string, score: number) {
    const files = verifiedSeasonFiles(download, input, episodes);
    const wanted = files?.find(entry => entry.episode === input.episode);
    if (!files || !wanted || !download.hash) return null;
    const hash = download.hash;
    if (serverStoreConfigured()) {
      const references = files.flatMap(({ episode, file }) => {
        const item_key = versionItemKey({ ...input, episode });
        return item_key ? [{ item_key, hash, torrent_id: download.id, file_id: file.id }] : [];
      });
      await Promise.all([
        writeTorBoxFileReferences(references).catch(() => undefined),
        publishPreparedSeasonPack(input, preset, files.map(entry => season * 10000 + entry.episode),
          { hash, magnet, title: download.name, size: download.size }, score),
        markSupersededTorrents(supersededSingles(downloads, download, files.map(entry => entry.episode), input)),
      ]);
    }
    return { state: "ready", streamHref: `/watch/${download.id}/${wanted.file.id}`, jobId: String(download.id), providerName: "TorBox",
      releaseTitle: download.name, progress: 1, detail: "Using a verified TorBox season pack." } satisfies WatchState;
  }
  for (const download of downloads) {
    if (!download.ready || !download.hash || download.files.length < episodes.length ||
      !evaluateReleaseIdentity(completeSeriesTitle(download.name) ?? download.name, { ...input, season: null }).accepted) continue;
    const result = await finalizePack(download, `magnet:?xt=urn:btih:${download.hash}`, 0);
    if (result) return result;
  }
  const profile = { ...(input.qualityProfile ?? await getPlaybackQuality(preset)), streaming: normalizeStreamingProfile(input.streamingProfile) };
  const query = `${input.title} S${String(season).padStart(2, "0")}`;
  const { results } = await searchWatchReleases(input, query, false, () => report("indexers"), "season", true);
  if (deadline && deadline - Date.now() < 3000) return null;
  const ranked = rankEligibleReleases(results, { ...input, cachedPackSearch: true }, profile, []);
  const usable = (hash: string | null): hash is string => Boolean(hash && !input.rejectedVersionHashes?.includes(hash) && !downloads.some(entry => entry.hash === hash));
  const candidates = new Map<string, NormalizedIndexerResult>();
  for (const candidate of ranked) {
    const hash = magnetInfoHash(candidate.sourceUrl ?? "");
    if (usable(hash) && !candidates.has(hash)) candidates.set(hash, candidate);
    if (candidates.size >= 6) break;
  }
  // Some indexers return a details link instead of a magnet; resolve a few of
  // the best so their packs are cache-checked too.
  if (candidates.size < 6 && !(deadline && deadline - Date.now() < 6000)) {
    const unresolved = ranked.filter(candidate => !magnetInfoHash(candidate.sourceUrl ?? ""));
    for (const candidate of await resolveMagnetCandidates(unresolved, Math.min(6 - candidates.size, PACK_RESOLVE_LIMIT))) {
      const hash = magnetInfoHash(candidate.sourceUrl!);
      if (usable(hash) && !candidates.has(hash)) candidates.set(hash, candidate);
    }
  }
  if (!candidates.size) return null;
  report("cache");
  const cached = await client.cachedFiles([...candidates.keys()], true, 2000);
  // Choose the best verified pack, not the first: direct delivery on this
  // device first, then how closely its files fit the profile.
  const verified = [...candidates].flatMap(([hash, candidate], index) => {
    const files = cached.get(hash);
    const covered = files && verifiedSeasonFiles(cachedDownload(hash, candidate.title, candidate.size ?? null, files), input, episodes);
    const wanted = covered?.find(entry => entry.episode === input.episode);
    if (!covered || !wanted) return [];
    const fit = covered.reduce((total, { episode, file }) => total + streamingFit(`${candidate.title} ${file.name}`, file.size, profile.streaming,
      { ...packEpisodeInput(input, episode), individualFile: true, hdrCapabilities: undefined }), 0) / covered.length;
    return [{ hash, candidate, index, fit, delivery: cachedDeliveryPriority(wanted.file.name, candidate.title, input) }];
  }).sort((a, b) => b.delivery - a.delivery || b.fit - a.fit || a.index - b.index);
  const best = verified[0];
  if (!best) return null;
  const { hash, candidate } = best;
  if (deadline && deadline - Date.now() < 2500) return null;
  const signal = AbortSignal.timeout(Math.min(4000, Math.max(1, (deadline ?? Date.now() + 4000) - Date.now() - 1200)));
  report("prepare");
  const job = await client.createTorrent(candidate.sourceUrl!, true, signal);
  await recordAddedTorrent(job, { hash }, "curated");
  const pending = { state: "preparing", jobId: job.jobId, providerName: candidate.providerName, releaseTitle: candidate.title,
    detail: "Preparing a verified TorBox season pack." } satisfies WatchState;
  if (!job.jobId) return pending;
  const check = () => client.getDownload(Number(job.jobId), 1000).catch(() => null);
  let ready = await check();
  if (!ready?.ready && deadline && deadline - Date.now() >= 4000) {
    await new Promise(resolve => setTimeout(resolve, 750));
    ready = await check();
  }
  if (!ready?.ready || ready.hash !== hash) return pending;
  return await finalizePack(ready, candidate.sourceUrl!, candidateScore(candidate, profile, null, input)) ?? pending;
}

/** Single-episode torrents in the account for episodes the adopted pack now
 * covers. Only torrents Novi recorded adding can be marked, so anything added
 * in TorBox itself is unaffected. */
export function supersededSingles(downloads: TorBoxDownload[], pack: TorBoxDownload, covered: readonly number[], input: AcquisitionInput) {
  if (!input.season) return [];
  return downloads.flatMap(download => {
    if (download.id === pack.id || !download.hash || download.hash === pack.hash || mainVideoFiles(download).length !== 1) return [];
    const episode = covered.find(number => {
      const selection = { ...input, episode: number, episodeName: null, absoluteEpisode: null };
      const file = selectMediaFile(download, input.season, number, null, selection);
      return file && matchesEpisodeFile(file.name, input.season!, number)
        && [download.name, movieBasename(file.name)].some(name => evaluateReleaseIdentity(name, { ...selection, year: null }).accepted);
    });
    return episode === undefined ? [] : [download.id];
  });
}

async function checkSubmittedFile(client: TorBoxClient, input: AcquisitionInput, state: WatchState, hash: string | null | undefined, deadline?: number) {
  if (!hash || !state.jobId || !/^\d+$/.test(state.jobId) || (deadline && Date.now() + 3000 >= deadline)) return state;
  const download = await client.getDownload(Number(state.jobId), 1000).catch(() => null);
  if (!download?.ready || download.hash !== hash) return state;
  const ready = inspectDownloads([download], input, state.jobId);
  return ready.state === "ready" ? rememberReadyTorBoxFile(input, ready, [download]) : state;
}

/** Inspect the account's TorBox downloads, preferring compatible copies when asked but never hiding a ready one. */
async function inspectAccountDownloads(client: TorBoxClient, input: AcquisitionInput): Promise<{ downloads: TorBoxDownload[]; current: WatchState; input: AcquisitionInput }> {
  const downloads = await client.listDownloads({ maxAgeMs: ACCOUNT_LISTING_REUSE_MS });
  const sizes = excludedFileSizes(downloads, input.excludedSources);
  if (sizes.length) input = { ...input, excludedFileSizes: sizes };
  const selectedDownloads = input.preferCompatible ? downloads.filter((item) => item.airlocked || downloadCompatibilityHint(`${item.name} ${item.files.map((file) => file.name).join(" ")}`) === 2) : downloads;
  let current = inspectDownloads(selectedDownloads, input);
  if (input.preferCompatible && current.state !== "ready") {
    const available = inspectDownloads(downloads, input);
    if (available.state === "ready") current = available;
  }
  return { downloads, current, input };
}

/**
 * Sizes of the files playback already excluded (a failed copy or the version a
 * viewer asked to replace). Another torrent's file of exactly this many bytes is
 * the same encode repackaged, such as the movie inside a collection pack, so
 * offering it as "a new version" would repeat the same failure.
 */
export function excludedFileSizes(downloads: readonly TorBoxDownload[], excludedSources: readonly string[] | undefined) {
  const sizes = new Set<number>();
  for (const href of excludedSources ?? []) {
    const match = /^\/watch\/(\d+)\/(\d+)$/.exec(href);
    const file = match && downloads.find(download => download.id === Number(match[1]))?.files.find(candidate => candidate.id === Number(match[2]));
    // Tiny files can share a size by chance; real video files effectively never do.
    if (file?.size && file.size >= MIN_IDENTICAL_FILE_BYTES) sizes.add(file.size);
  }
  return [...sizes];
}
const MIN_IDENTICAL_FILE_BYTES = 50_000_000;

/** Manual identity comes from the exact mapping. Explicit/default sources may
 * attempt browser playback; language, exclusions and file identity still apply. */
async function inspectManualVersion(input: AcquisitionInput, client: TorBoxClient): Promise<WatchState | null> {
  const reject = (detail: string, code: string) => { if (input.savedVersionId) throw new AcquisitionError(detail, 409, code); };
  const preferred = (version: SavedMediaVersion) => input.mediaType === "movie" ? version.id === input.preferredVersionId : version.hash === input.preferredSourceHash;
  const versions = [...(input.manualVersions ?? [])].sort((a, b) => Number(preferred(b)) - Number(preferred(a)) ||
    streamingFit(`${b.label} ${b.file_path}`, b.file_size, normalizeStreamingProfile(input.streamingProfile), { ...input, individualFile: true })
    - streamingFit(`${a.label} ${a.file_path}`, a.file_size, normalizeStreamingProfile(input.streamingProfile), { ...input, individualFile: true }));
  const downloads = new Map<number, TorBoxDownload | null>();
  for (const version of versions.slice(0, 12)) {
    try {
      if (!downloads.has(version.torrent_id)) downloads.set(version.torrent_id, await client.getDownload(version.torrent_id));
      const download = downloads.get(version.torrent_id);
      if (!download) { reject("This saved torrent is no longer available in the connected TorBox account. Inspect and relink the version in Settings.", "saved_version_torrent_missing"); continue; }
      if (!download.ready) { reject("TorBox has not marked this saved torrent ready for playback. Check its status and try again when it is ready.", "saved_version_not_ready"); continue; }
      const file = mappedFile(version, download);
      if (!file) { reject("The saved video no longer matches this torrent's hash, file path or size. Inspect and relink the version in Settings.", "saved_version_file_changed"); continue; }
      if (!allowedWatchFile(download, file, preferred(version) ? { ...input, savedVersionId: version.id } : input, true)) {
        reject("This saved file is excluded by the current source rejection or playback language settings. Check those preferences or choose another version.", "saved_version_filtered");
        continue;
      }
      const compatible = input.directOnly || isBrowserCompatibleName(`${download.name} ${file.name}`);
      return { state: "ready", jobId: String(download.id), streamHref: `/watch/${download.id}/${file.id}${input.savedVersionId || preferred(version) ? "?manual=1" : compatible ? "" : "?delivery=hls"}`, progress: 1,
        releaseTitle: version.label, providerName: "TorBox", detail: "Using a manually saved version." };
    } catch (error) {
      // Exact selection must preserve provider failures and the actual rejection;
      // normal Watch may still try another saved encoding without changing mappings.
      if (input.savedVersionId) throw error;
    }
  }
  if (input.savedVersionId) throw new AcquisitionError("This saved version is unavailable or incompatible with this device. Choose another version or use normal Watch.", 409, "saved_version_unavailable");
  return null;
}

async function inspectSavedTorBoxFile(input: AcquisitionInput, client: TorBoxClient): Promise<WatchState | null> {
  const reference = await readTorBoxFileReference(input);
  if (!reference || input.rejectedVersionHashes?.includes(reference.hash)) return null;
  try {
    const download = await client.getDownload(reference.torrent_id);
    if (!download?.ready || download.hash !== reference.hash) return null;
    const state = inspectDownloads([download], input, String(download.id));
    if (state.state !== "ready") return null;
    const file = state.streamHref?.match(/^\/watch\/\d+\/(\d+)(?:\?|$)/)?.[1];
    return Number(file) === reference.file_id ? state : rememberReadyTorBoxFile(input, state, [download]);
  } catch { return null; }
}

async function rememberReadyTorBoxFile(input: AcquisitionInput, state: WatchState, downloads: TorBoxDownload[]): Promise<WatchState> {
  const match = state.state === "ready" && state.streamHref?.match(/^\/watch\/(\d+)\/(\d+)(?:\?|$)/);
  if (match) {
    const download = downloads.find(item => item.id === Number(match[1]));
    if (download?.hash) await rememberTorBoxFile(input, { hash: download.hash, torrent_id: download.id, file_id: Number(match[2]) });
  }
  return state;
}

async function startCuratedWatch(client: TorBoxClient, pick: CuratedTorrent, input: AcquisitionInput, downloads: TorBoxDownload[], report: WatchProgress, deadline?: number): Promise<WatchState | null> {
  const profile = normalizeStreamingProfile(input.streamingProfile);
  if (input.rejectedVersionHashes?.includes(pick.hash) || downloads.some(download => download.hash === pick.hash)) return null;
  try {
    const preview = await curatedPreview(client, pick);
    const file = preview && selectMediaFile(preview, input.season, input.episode, input.absoluteEpisode, input);
    if (!file || !nearStreamingTarget(`${pick.title} ${file.name}`, file.size, profile, {
      ...input, individualFile: true, dynamicRange: dynamicRangeFileHint(pick.title, file.name),
    })) return null;
    if (deadline && Date.now() >= deadline) return null;
    report("prepare");
    const job = await client.createTorrent(pick.magnet, true);
    await recordAddedTorrent(job, { hash: pick.hash }, "curated");
    return { state: "preparing", jobId: job.jobId, detail: "Preparing a saved TorBox release.", providerName: "TorBox", releaseTitle: pick.title };
  } catch { return null; }
}

async function curatedPreview(client: TorBoxClient, pick: Omit<CuratedTorrent, "scope">): Promise<TorBoxDownload | null> {
  const files = (await client.cachedFiles([pick.hash])).get(pick.hash);
  if (!files?.length) return null;
  return cachedDownload(pick.hash, pick.title, pick.size, files);
}

type CachedVideoFiles = Array<Pick<TorBoxFile, "name" | "size" | "mediaType">>;
function cachedDownload(hash: string, name: string, size: number | null, files: CachedVideoFiles): TorBoxDownload {
  return {
    id: -1, name, hash, state: "cached", progress: 1, size, ready: true, cached: true,
    files: files.map((file, id) => ({ ...file, id, streamable: true })),
  };
}

function resolveCandidateSource(candidate: NormalizedIndexerResult): Promise<TorrentSource> {
  if (magnetInfoHash(candidate.sourceUrl ?? "")) return Promise.resolve({ magnet: candidate.sourceUrl! });
  return candidate.protocol === "native" ? resolveNativeSource(candidate.providerId, candidate.sourceUrl!) : resolveConfiguredSource(candidate.providerId, candidate.sourceUrl!);
}

/** Each resolution is an indexer request; Workers Free allows 50 per request. */
const PACK_RESOLVE_LIMIT = 2;

/** Resolve up to `limit` link-only results, keeping those that yield a magnet. */
async function resolveMagnetCandidates(candidates: NormalizedIndexerResult[], limit: number): Promise<NormalizedIndexerResult[]> {
  const resolved = await Promise.all(candidates.filter(candidate => candidate.sourceUrl).slice(0, Math.max(0, limit)).map(async (candidate): Promise<NormalizedIndexerResult | null> => {
    try {
      const source = await resolveCandidateSource(candidate);
      return source.magnet && magnetInfoHash(source.magnet) ? { ...candidate, sourceUrl: source.magnet } : null;
    } catch { return null; }
  }));
  return resolved.filter((candidate): candidate is NormalizedIndexerResult => candidate !== null);
}

async function promoteVerifiedLiveRelease(client: TorBoxClient, pick: CuratedTorrent, input: AcquisitionInput, candidate: NormalizedIndexerResult, hash: string, magnet: string) {
  const profile = normalizeStreamingProfile(input.streamingProfile);
  if (input.requestedEdition && input.requestedEdition !== "theatrical" || pick.hash === hash || (input.mediaType === "series" && pick.scope % 10000 === 0)
    || profile.preset !== "balanced" || profile.gbPerHour !== 1 || profile.releaseLanguage !== "english"
    || profile.hdrPreference !== "auto" || input.preferCompatible || input.preferConservativeFormats || input.download
    || input.rejectedVersionHashes?.length || input.excludedSources?.length) return;
  const release = { hash, magnet, title: candidate.title, size: candidate.size && candidate.size > 0 ? candidate.size : null };
  try {
    const preview = await curatedPreview(client, release);
    if (!preview || mainVideoFiles(preview).length !== 1) return;
    const file = selectMediaFile(preview, input.season, input.episode, input.absoluteEpisode, input);
    if (!file || !nearStreamingTarget(`${release.title} ${file.name}`, file.size, profile, { ...input, individualFile: true })) return;
    const score = candidateScore(candidate, { ...BUILT_IN_SEARCH_PROFILES[1], streaming: profile }, null, {
      mediaType: input.mediaType, individualFile: true, runtimeMinutes: input.runtimeMinutes,
    }) + 60;
    await promoteCuratedTorrent(input, pick.scope, release, score);
  } catch { /* Live playback can proceed when verification is unavailable. */ }
}

/** Resolve only server-owned media so clients can report the acquisition phases accurately. */
/** Resolve only existing TorBox work; this never contacts an indexer or submits a torrent. */
export async function inspectTorBoxWatch(input: AcquisitionInput): Promise<WatchState> {
  const client = new TorBoxClient();
  input=await playbackSelection(input, client);
  const manual = await inspectManualVersion(input, client);
  if (manual) return manual;
  const saved = await inspectSavedTorBoxFile(input, client);
  if (saved) return saved;
  const { downloads, current } = await inspectAccountDownloads(client, input);
  return current.state === "preparing" ? { state: "missing", detail: "Checking for a cached release before waiting for this download…" }
    : rememberReadyTorBoxFile(input, current, downloads);
}

/** Resolve protected copies with playback's device, HDR and rejected-version checks. */
export async function preferredAirlockWatch(input: AcquisitionInput): Promise<WatchState | null> {
  if (!await versionAccountScope()) return null;
  const client = new TorBoxClient();
  let downloads: TorBoxDownload[];
  try { downloads = (await client.listDownloads({ maxAgeMs: ACCOUNT_LISTING_REUSE_MS })).filter(download => download.airlocked && download.ready); }
  catch (error) { if (error instanceof TorBoxClientError) return null; throw error; }
  if (!downloads.length) return null;
  const selection = await playbackSelection(input, client);
  const result = inspectDownloads(downloads, selection);
  return result.state === "ready" ? result : null;
}

export async function inspectWatch(title: string, jobId?: string | null, season?: number | null, episode?: number | null, year?: string | null, mediaType?: "series" | "movie" | null, absoluteEpisode?: number | null, isAnime = false, selection?: AcquisitionInput): Promise<WatchState> {
  const client = new TorBoxClient();
  if (selection) {
    selection=await playbackSelection(selection, client);
    const manual = await inspectManualVersion(selection, client);
    if (manual) return manual;
  }
  if (selection && !jobId) {
    const saved = await inspectSavedTorBoxFile(selection, client);
    if (saved) return saved;
  }
  // A missing media type still matches without the plausibility check, so pass it separately.
  const target = selection ?? { title, year: year ?? null, mediaType: mediaType ?? "series", season, episode, absoluteEpisode, isAnime, tvdbId: 0, scope: "", query: "" };
  const exact = jobId ? await client.getDownload(Number(jobId)) : null;
  const exactResult = exact ? inspectDownloads([exact], target, jobId, mediaType ?? null) : null;
  if (exact && exactResult?.state === "ready") return selection ? rememberReadyTorBoxFile(selection, exactResult, [exact]) : exactResult;
  if (exactResult?.state === "preparing") return exactResult;
  // A poll for a job TorBox has not listed yet must not download and parse the whole
  // account every few seconds (several MB, over Workers Free's CPU budget). Report it
  // missing; clients re-acquire after repeated misses, which checks the account.
  if (jobId && selection && !exact) return { state: "missing", jobId, detail: "Waiting for TorBox to list the selected download." };
  const downloads = await client.listDownloads({ maxAgeMs: ACCOUNT_LISTING_REUSE_MS });
  const fallback = inspectDownloads(downloads, target, null, mediaType ?? null);
  if (fallback.state === "missing" && exactResult?.state === "incompatible") return exactResult;
  return selection ? rememberReadyTorBoxFile(selection, fallback, downloads) : fallback;
}

function inspectDownloads(downloads: TorBoxDownload[], selection: AcquisitionInput, jobId: string | null = null, mediaType: "series" | "movie" | null = selection.mediaType): WatchState {
  const { title, season, episode, year, absoluteEpisode, isAnime = false } = selection;
  downloads = downloads.map(download => ({ ...download, files: download.files.filter(file => allowedWatchFile(download, file, selection)) }));
  const matchingYear = mediaType === "movie" ? year ?? null : null;
  const exact = jobId ? downloads.find((item) => String(item.id) === jobId && !(selection.excludedSources?.some(source => source.startsWith(`/watch/${item.id}/`)) && !selectMediaFile(item, season, episode, absoluteEpisode, selection))) : null;
  const language = selection.streamingProfile?.releaseLanguage;
  if (exact && !acceptsPlaybackLanguage(language ? exact.name : `${exact.name} ${mainVideoFiles(exact).map(file => file.name).join(" ")}`, isAnime, language, title, selection.episodeName)) {
    return { state: "incompatible", jobId: String(exact.id), progress: exact.progress, detail: "The selected release is tagged with non-English audio. Novi is searching for an English release." };
  }
  if (exact?.ready && !selectMediaFile(exact, season, episode, absoluteEpisode, selection)) return { state: "incompatible", jobId: String(exact.id), progress: 1, detail: "The selected release contains no playable media files. Novi is searching for a different release." };
  const exactMatch = exact ? evaluateReleaseIdentity(mediaType === "movie" ? selectMediaFile(exact, season, episode, absoluteEpisode, selection)?.name ?? exact.name : `${exact.name} ${mainVideoFiles(exact).map((file)=>file.name).join(" ")}`, { title, year: matchingYear, mediaType: mediaType ?? "series", season, episode, absoluteEpisode, isAnime }, [], true) : null;
  if (exact && exactMatch && !exactMatch.accepted) return { state: "incompatible", jobId: String(exact.id), progress: exact.progress, detail: "The selected release resolves to the wrong title, year, or media type. Novi is searching for a different release." };
  const submitted = exact && exactMatch?.accepted && hasPlausibleMediaIntent(`${exact.name} ${mainVideoFiles(exact).map((file) => file.name).join(" ")}`, title, mediaType ?? "series", matchingYear) ? exact : null;
  const downloadMatch: DownloadMatch = { title, titleAliases: selection.titleAliases, season, episode, year: matchingYear, absoluteEpisode, preferAnimeAudio: isAnime, mediaType };
  const match = submitted ?? findDownload(downloads.filter((download) => download.ready), downloadMatch, selection) ?? findDownload(downloads, downloadMatch, selection);
  if (!match) return { state: "missing", detail: "No matching TorBox download exists yet." };
  const file = selectMediaFile(match, season, episode, absoluteEpisode, selection);
  if (match.ready && file) {
    const compatible = selection.directOnly || isBrowserCompatibleName(`${match.name} ${file.name}`);
    return { state: "ready", jobId: String(match.id), streamHref: `/watch/${match.id}/${file.id}${compatible ? "" : "?delivery=hls"}`, progress: 1, detail: compatible ? "Ready to stream from TorBox." : "Ready through Novi compatible streaming." };
  }
  if (match.ready) return { state: "incompatible", jobId: String(match.id), progress: 1, detail: "The selected release contains no playable media files. Press Watch Now again to search for a different release." };
  return { state: "preparing", jobId: String(match.id), progress: match.progress, detail: `Reusing the matching TorBox download. TorBox is preparing ${match.name}.` };
}

let backupPreparation: PreparationCache<boolean> | undefined;
export async function prepareWatchBackups(input: AcquisitionInput) {
  const client = new TorBoxClient();
  input = await playbackSelection(input, client);
  if (input.savedVersionId || input.manualVersions?.length) return;
  const item = versionItemKey(input), scope = await versionAccountScope();
  if (!item || !scope || !input.directOnly) return;
  backupPreparation ??= new PreparationCache<boolean>(30_000, 40, 2);
  await backupPreparation.run(JSON.stringify([scope, item, selectionIdentity(input)]), async () => {
    if (await inspectSavedTorBoxFile(input, client)) return true;
    const { downloads, current } = await inspectAccountDownloads(client, input);
    if (current.state === "ready") return true;
    const verified = new Map<string, { hash: string; candidate: VersionCandidate }>();
    for (let round = 0; round < 2 && verified.size < 3; round++) {
      let plan: Awaited<ReturnType<typeof submitBestTorrent>>;
      try { plan = await submitBestTorrent(client, { ...input, skipSavedVersions: true }, true, downloads, { saveOnly: true, selected: true }); }
      catch (error) { if (error instanceof AcquisitionError && (error.status === 404 || error.code === "search_sources_busy")) break; throw error; }
      if (!("versions" in plan) || !plan.versions?.length) break;
      // Verify backups from TorBox's cache instead of adding them to the account: an
      // unused backup would otherwise stay in TorBox forever. A backup is added only
      // when playback actually falls back to it.
      const pending = plan.versions.filter(entry => !verified.has(entry.hash));
      let previews: Awaited<ReturnType<TorBoxClient["cachedFiles"]>>;
      try { previews = await client.cachedFiles(pending.filter(entry => !downloads.some(row => row.hash === entry.hash && row.ready)).map(entry => entry.hash)); }
      catch (error) {
        if (error instanceof TorBoxClientError && (error.status === 429 || error.status === 401 || error.status === 403 || error.retryAfter)) throw error;
        break;
      }
      for (const entry of pending) {
        const existing = downloads.find(row => row.hash === entry.hash && row.ready);
        const files = previews.get(entry.hash);
        const preview: TorBoxDownload | null = existing ?? (files?.length ? { id: -1, name: entry.candidate.title, hash: entry.hash, state: "cached", progress: 1, size: entry.candidate.size ?? null, ready: true, cached: true,
          files: files.map((file, id) => ({ ...file, id, streamable: true })) } : null);
        const file = preview && selectMediaFile(preview, input.season, input.episode, input.absoluteEpisode, input);
        if (file) verified.set(entry.hash, { hash: entry.hash, candidate: { ...entry.candidate, ...(existing ? { torrentId: existing.id, fileId: file.id } : {}), fileName: file.name, size: file.size } });
      }
    }
    if (verified.size) await saveVersions(scope, item, [...verified.values()].slice(0, 3), undefined, selectionIdentity(input));
    return true;
  }, true);
}

function selectionIdentity(input: AcquisitionInput) {
  return JSON.stringify([input.requestedEdition, input.streamingProfile, input.preferConservativeFormats, Boolean(input.preferCompatible), Boolean(input.download), input.deviceProfile, input.hdrCapabilities]);
}

async function submitBestTorrent(torbox: TorBoxClient, input: AcquisitionInput, cachedOnly: boolean, knownDownloads: TorBoxDownload[] = [], attempt: {
  selected?: boolean; saveOnly?: boolean; report?: WatchProgress; curated?: CuratedTorrent; broaden?: boolean; verifyFiles?: boolean; nextEpisode?: boolean; deadline?: number; seasonPackChecked?: boolean;
} = {}) {
  const releaseLanguage = input.streamingProfile?.releaseLanguage;
  if (!attempt.selected) input=await playbackSelection(input, torbox);
  const report = attempt.report ?? (() => {}), saveOnly = attempt.saveOnly === true;
  const checkedHashes = new Map<string, boolean>();
  const checkCached = async (hashes: string[]) => {
    const unknown = [...new Set(hashes)].filter(hash => !checkedHashes.has(hash));
    if (unknown.length) {
      report("cache");
      const cached = await torbox.cachedHashes(unknown);
      for (const hash of unknown) checkedHashes.set(hash, cached.has(hash));
    }
    return new Set(hashes.filter(hash => checkedHashes.get(hash)));
  };
  const editionQuery = input.requestedEdition && !["unknown", "theatrical"].includes(input.requestedEdition) ? `${input.query} ${input.requestedEdition.replaceAll("-", " ")}` : input.query;
  // An alias the primary query cannot return gets its own search. Workers Free
  // only spends that indexer fan-out when the primary search finds nothing.
  const aliasQuery = aliasSearchQuery({ title: input.title, query: editionQuery, titleAliases: input.titleAliases });
  const queries = [editionQuery, ...(input.isAnime && Number.isInteger(input.absoluteEpisode) ? [`${input.title} ${input.absoluteEpisode}`] : [])];
  const item = input.directOnly ? versionItemKey(input) : null, scope = item ? await versionAccountScope() : null;
  const selectionKey = selectionIdentity(input);
  const saved = item && scope && !input.skipSavedVersions ? (input.versionRows ?? await readVersions(scope, item)).filter(row => !row.rejected && row.candidate.selectionKey === selectionKey && Date.now() - Date.parse(row.updatedAt) < 6 * 60 * 60_000).map(row => ({ ...row.candidate, sourceUrl: `magnet:?xt=urn:btih:${row.hash}` })) : [];
  if (saved.length) report("versions");
  const savedCached = saved.length ? await checkCached(saved.flatMap(row => magnetInfoHash(row.sourceUrl!) ?? [])) : new Set<string>();
  const reusable = saved.filter(row => savedCached.has(magnetInfoHash(row.sourceUrl!)!));
  if (!reusable.length) report("releases");
  const rejected = knownDownloads.filter((download) => download.ready && (!selectMediaFile(download, input.season, input.episode, input.absoluteEpisode, input)));
  const rejectedHashes = new Set([...(input.rejectedVersionHashes ?? []), ...rejected.flatMap(download => download.hash ? [download.hash] : [])]);
  const accountHashes = new Set(knownDownloads.flatMap(download => download.hash ? [download.hash] : []));
  const checkedFiles = new Map<string, CachedVideoFiles>();
  const checkedFileHashes = new Set<string>();
  const profile = { ...(input.qualityProfile ?? await getPlaybackQuality(normalizeStreamingProfile(input.streamingProfile).preset)) };
  profile.streaming = { ...normalizeStreamingProfile(input.streamingProfile), releaseLanguage };
  function rank(results: NormalizedIndexerResult[], pack = false) {
    const merged = new Map(results.map(candidate => [`${candidate.providerId}:${candidate.resultId}`, candidate]));
    const eligible = rankEligibleReleases([...merged.values()], pack ? { ...input, cachedPackSearch: true } : input, profile, rejected)
      .filter(candidate => (!input.requestedEdition || editionMatches(candidate.title, input.requestedEdition))
        && (pack || directFormatAllowed(candidate.title, input)) && !input.rejectedVersionHashes?.includes(magnetInfoHash(candidate.sourceUrl ?? "") ?? ""));
    return eligible.sort((a, b) => (input.preferConservativeFormats || input.preferCompatible ? directCandidateHint(b.title) - directCandidateHint(a.title) : 0) || successPriority(magnetInfoHash(b.sourceUrl ?? ""), b, input) - successPriority(magnetInfoHash(a.sourceUrl ?? ""), a, input));
  }
  async function readCachedFiles(hashes: string[], timeoutMs?: number) {
    if (!hashes.length) return;
    report("cache");
    const files = await torbox.cachedFiles(hashes, true, timeoutMs);
    for (const hash of hashes) {
      // Do not retain an early miss. Cache availability can change during discovery.
      if (timeoutMs !== undefined && !files.has(hash)) continue;
      checkedFileHashes.add(hash);
      checkedHashes.set(hash, files.has(hash));
    }
    for (const [hash, entries] of files) checkedFiles.set(hash, entries);
  }
  let earlyCheck: Promise<void> | undefined;
  let discoveryComplete = false;
  const onResults = (results: NormalizedIndexerResult[]) => {
    if (earlyCheck || discoveryComplete) return;
    const hashes = [...new Set(rank(results).flatMap(candidate => {
      const hash = magnetInfoHash(candidate.sourceUrl ?? "");
      return hash && !rejectedHashes.has(hash) && !accountHashes.has(hash) ? [hash] : [];
    }))].slice(0, 3);
    // One short batch may overlap discovery. If it fails the regular path still checks the result.
    if (hashes.length) earlyCheck = readCachedFiles(hashes, 1500).catch(() => undefined);
  };
  const search = (query: string, pack?: "season" | "series") => searchWatchReleases(input, query, saveOnly, () => report("indexers"), pack, true,
    !pack && attempt.verifyFiles && !attempt.nextEpisode && !saveOnly ? onResults : undefined);
  const responses = await (reusable.length ? Promise.resolve([{ results: reusable }]) : Promise.all(queries.map(query => search(query))))
    .finally(async () => { discoveryComplete = true; await earlyCheck; });
  let ranked = rank(responses.flatMap(response => response.results));
  // Which sources answered: an empty result from a busy source is not "no copy exists".
  const searchedProviders = responses.flatMap(response => "providers" in response ? response.providers : []);
  if (!ranked.length && aliasQuery && !reusable.length) {
    try {
      const alias = await search(aliasQuery);
      ranked = rank(alias.results);
      for (const provider of alias.providers) {
        const index = searchedProviders.findIndex(item => item.id === provider.id);
        // A source that answered either search counts as having answered.
        if (index < 0) searchedProviders.push(provider);
        else if (searchedProviders[index].status === "failed") searchedProviders[index] = provider;
      }
    } catch { /* The primary search result stands. */ }
  }
  if (!ranked[0]?.sourceUrl && reusable.length) return submitBestTorrent(torbox, { ...input, skipSavedVersions: true }, cachedOnly, knownDownloads, { ...attempt, selected: true });
  try {
    const resolve = resolveCandidateSource;
    async function verifyCachedFiles(candidates: { hash: string; candidate: NormalizedIndexerResult }[], pack = false) {
      const unknown = candidates.map(({ hash }) => hash).filter(hash => !checkedFileHashes.has(hash));
      await readCachedFiles(unknown);
      return new Map(candidates.flatMap(({ hash, candidate }): Array<[string, number]> => {
        const files = checkedFiles.get(hash);
        const preview = files && cachedDownload(hash, candidate.title, candidate.size ?? null, files);
        const file = preview && selectMediaFile(preview, input.season, input.episode, input.absoluteEpisode, input);
        if (!file) return [];
        if (input.mediaType === "series") {
          if (pack && !matchesEpisodeFile(file.name, input.season!, input.episode!, input.absoluteEpisode, input.episodeName)) return [];
          const filename = movieBasename(file.name);
          const identity = parseReleaseIdentity(filename);
          if (identity.mediaType === "series" && identity.normalizedTitle && !evaluateReleaseIdentity(filename, { ...input, year: null }).accepted) return [];
        }
        return [[hash, cachedDeliveryPriority(file.name, candidate.title, input)]];
      }));
    }
    async function verifiedCached(candidates: NormalizedIndexerResult[], pack = false) {
      const byHash = new Map<string, NormalizedIndexerResult>();
      for (const candidate of candidates) {
        const hash = magnetInfoHash(candidate.sourceUrl ?? "");
        if (hash && !rejectedHashes.has(hash) && !accountHashes.has(hash) && !byHash.has(hash)) byHash.set(hash, candidate);
        if (byHash.size === 10) break;
      }
      if (byHash.size < 10) {
        const unresolved = candidates.filter(candidate => !magnetInfoHash(candidate.sourceUrl ?? ""));
        for (const candidate of await resolveMagnetCandidates(unresolved, Math.min(10 - byHash.size, PACK_RESOLVE_LIMIT))) {
          const hash = magnetInfoHash(candidate.sourceUrl!)!;
          if (!rejectedHashes.has(hash) && !accountHashes.has(hash) && !byHash.has(hash)) byHash.set(hash, candidate);
        }
      }
      const verified = await verifyCachedFiles([...byHash].map(([hash, candidate]) => ({ hash, candidate })), pack);
      const usable = [...byHash].flatMap(([hash, candidate]) => verified.has(hash) ? [candidate] : []);
      return findCachedRelease(usable, resolve, async hashes => new Set(hashes), rejectedHashes, 1, async () => verified);
    }
    let availability = attempt.nextEpisode ? await verifiedCached(ranked) : await findCachedRelease(ranked, resolve, checkCached, rejectedHashes, item ? 3 : 1,
      attempt.verifyFiles ? verifyCachedFiles : undefined);
    if (attempt.verifyFiles && reusable.length && !availability.selected) {
      return submitBestTorrent(torbox, { ...input, skipSavedVersions: true }, cachedOnly, knownDownloads, { ...attempt, selected: true });
    }
    // Text-only fallback is capped on Workers. A large exact URL resolution pass
    // already spent its budget; preserve the normal exact-source path in that case.
    if (!availability.selected && !saveOnly && attempt.broaden && input.mediaType === "series" && input.season != null && input.season > 0 && input.episode != null
      && (attempt.nextEpisode || ranked.slice(0, 100).filter(candidate => !magnetInfoHash(candidate.sourceUrl ?? "")).length <= 1)) {
      const seasonLabel = `S${String(input.season).padStart(2, "0")}`;
      const queries: ReadonlyArray<readonly [string, "season" | "series"]> = [[`${input.title} ${seasonLabel}`, "season"], [input.title, "series"]];
      for (const [query, pack] of queries) {
        if (pack === "season" && attempt.seasonPackChecked) continue;
        if (attempt.deadline && Date.now() + 3000 >= attempt.deadline) break;
        try {
          const broader = rank((await search(query, pack)).results, true);
          const verified = await verifiedCached(broader, true);
          if (verified.selected) { availability = verified; break; }
        } catch (error) {
          if (!ranked.length && error instanceof TorBoxClientError && (error.status === 429 || error.retryAfter)) throw error;
          // Preserve the exact-source path when optional discovery is unavailable.
        }
      }
    }
    if (!ranked.length && !availability.selected) {
      const empty = explainEmptySearch(dedupeProviders(searchedProviders));
      throw new AcquisitionError(empty.message, empty.status, empty.code, empty.retryAfter);
    }
    if (item && scope && availability.selections.length) await saveVersions(scope, item, availability.selections, undefined, selectionKey);
    if (saveOnly) return { jobId: "", detail: "Saved cached version candidates.", candidate: ranked[0], profile, versions: availability.selections };
    if (cachedOnly && !availability.selected) throw new AcquisitionError("No suitable cached release was found. Waiting for the existing download.", 404, "no_cached_candidate");
    if (attempt.nextEpisode) ranked = ranked.filter(candidate => {
      const hash = magnetInfoHash(candidate.sourceUrl ?? "");
      return input.season != null && input.episode != null
        && matchesEpisodeFile(candidate.title, input.season, input.episode, input.isAnime ? input.absoluteEpisode : undefined)
        && (!hash || checkedFileHashes.has(hash) && !accountHashes.has(hash) && !checkedFiles.has(hash));
    });
    const remaining = ranked.filter(item => !availability.excluded.has(item));
    const candidate = availability.selected?.candidate
      ?? remaining.find(item => availability.resolved.has(item) || magnetInfoHash(item.sourceUrl ?? "")) ?? remaining[0];
    if (!candidate) throw new AcquisitionError("None of the available releases could be opened or used on this device. Try again later or choose another playback quality.", 404, "no_compatible_candidate");
    const source = availability.selected?.source ?? availability.resolved.get(candidate) ?? await resolve(candidate);
    const sourceHash = source.magnet ? magnetInfoHash(source.magnet) : source.file ? await torrentInfoHash(source.file) : null;
    if (sourceHash && rejectedHashes.has(sourceHash)) throw new AcquisitionError("This release resolves to a file already rejected for this device. Try a different playback quality or try again later.", 404, "no_compatible_candidate");
    if (attempt.nextEpisode && sourceHash && accountHashes.has(sourceHash)) return { jobId: String(knownDownloads.find(download => download.hash === sourceHash)!.id), detail: "Reusing a TorBox download.", candidate, profile, sourceHash, useCache: false };
    if (attempt.deadline && Date.now() >= attempt.deadline) throw new AcquisitionError("Next-episode preparation timed out.", 503, "preparation_deadline");
    // Guard against cache expiry between checking and adding. Never unexpectedly
    // download a release that was chosen specifically for instant availability.
    const useCache = Boolean(availability.selected) || cachedOnly;
    report("prepare");
    const job = source.magnet ? await torbox.createTorrent(source.magnet, useCache) : await torbox.createTorrentFile(source.file!, source.filename || "release.torrent", useCache);
    // Record only Watch's own adds of a release the account did not already hold.
    if (attempt.selected && !(sourceHash && knownDownloads.some(download => download.hash === sourceHash))) await recordAddedTorrent(job, { hash: sourceHash }, "playback");
    if (attempt.curated && !reusable.length && availability.selected && sourceHash && source.magnet) {
      await promoteVerifiedLiveRelease(torbox, attempt.curated, input, candidate, sourceHash, source.magnet);
    }
    return { ...job, detail: availability.selected ? `Using a cached TorBox release: ${candidate.title}. Preparing playback…` : job.detail, candidate, profile, sourceHash, useCache };
  } catch (error) {
    if (error instanceof AcquisitionError) throw error;
    if (error instanceof IndexerClientError || error instanceof TorBoxClientError) throw new AcquisitionError(error.message, error.status, error.code);
    throw error;
  }
}

async function resolveConfiguredSource(providerId: string, sourceUrl: string) {
  const configurations = await resolveIndexerConfigurations();
  const indexer = configurations.find((item) => item.id === providerId);
  if (!indexer) throw new AcquisitionError("The selected indexer configuration is unavailable.", 502, "indexer_configuration_missing");
  return new IndexerClient().resolveTorrentSource(indexer, sourceUrl);
}

/** What a TorBox download must match; `year` is only meaningful for movies. */
export interface DownloadMatch { title: string; titleAliases?: readonly string[]; season?: number | null; episode?: number | null; year?: string | null; absoluteEpisode?: number | null; minimumAudioTier?: number; preferAnimeAudio?: boolean; mediaType?: "movie" | "series" | null }
function downloadMatchFor(input: AcquisitionInput, minimumAudioTier = 0): DownloadMatch {
  return { title: input.title, titleAliases: input.titleAliases, season: input.season, episode: input.episode, year: input.mediaType === "movie" ? input.year : null, absoluteEpisode: input.absoluteEpisode, minimumAudioTier, preferAnimeAudio: input.isAnime, mediaType: input.mediaType };
}
export function findDownload(downloads: TorBoxDownload[], match: DownloadMatch, selection?: AcquisitionInput) {
  const { title, season, episode, absoluteEpisode, minimumAudioTier = 0, preferAnimeAudio = false } = match;
  const language = selection?.streamingProfile?.releaseLanguage;
  return downloads.filter(download => !language || acceptsPlaybackLanguage(download.name, preferAnimeAudio, language, title, selection?.episodeName))
    .filter(download => !selection || !download.ready && !mainVideoFiles(download).length || Boolean(selectMediaFile(download, season, episode, absoluteEpisode, selection)))
    .filter(download => !minimumAudioTier || animeAudioTier(download.name) >= minimumAudioTier)
    .map(download => ({ download, score: downloadMatchScore(download, match, selection?.episodeName, language) }))
    .filter((match) => match.score >= 0)
    .sort((left, right) => (selection?.manualLibraryVersions?.length ? 0 : Number(Boolean(right.download.airlocked)) - Number(Boolean(left.download.airlocked))) || (selection?.preferConservativeFormats || selection?.preferCompatible ? directCandidateHint(`${right.download.name} ${right.download.files.map(file => file.name).join(" ")}`) - directCandidateHint(`${left.download.name} ${left.download.files.map(file => file.name).join(" ")}`) : 0) || (preferAnimeAudio ? animeAudioTier(right.download.name) - animeAudioTier(left.download.name) : 0) || (selection ? successPriority(right.download.hash, existingRelease(right.download, selectMediaFile(right.download, season, episode, absoluteEpisode, selection)!), selection) - successPriority(left.download.hash, existingRelease(left.download, selectMediaFile(left.download, season, episode, absoluteEpisode, selection)!), selection) : 0) || (selection ? existingFit(right.download, selection) - existingFit(left.download, selection) : 0) || right.score - left.score)[0]?.download;
}
/** Match saved torrents with the same title/episode rules as playback. */
export function matchingAirlockDownloads(downloads: TorBoxDownload[], input: AcquisitionInput) {
  return downloads.filter(download => download.ready && findDownload([download], downloadMatchFor(input), input));
}

function existingRelease(download: TorBoxDownload, file: TorBoxDownload["files"][number]): NormalizedIndexerResult {
  return { providerId: "torbox-existing", providerName: "TorBox", protocol: "native", resultId: String(download.id), title: `${download.name} ${file?.name ?? ""}`, size: file?.size ?? 0, publishedAt: null, categories: [], seeders: null, peers: null, grabs: null };
}
function successPriority(hash: string | null | undefined, candidate: NormalizedIndexerResult, input: AcquisitionInput) {
  const index = hash ? input.successfulVersionHashes?.indexOf(hash) ?? -1 : -1;
  return index >= 0 && !input.rejectedVersionHashes?.includes(hash!) && nearStreamingTarget(candidate.title, candidate.size, normalizeStreamingProfile(input.streamingProfile), { ...input, individualFile: candidate.providerId === "torbox-existing" }) ? 3 - index : 0;
}
function existingFit(download: TorBoxDownload, input: AcquisitionInput) {
  const file = selectMediaFile(download, input.season, input.episode, input.absoluteEpisode, input);
  return file ? streamingFit(`${download.name} ${file.name}`, file.size, normalizeStreamingProfile(input.streamingProfile), { ...input, individualFile: true, dynamicRange: dynamicRangeFileHint(download.name, file.name) }) : 0;
}
function downloadMatchScore(download: TorBoxDownload, match: DownloadMatch, episodeName?: string | null, language?: StreamingProfile["releaseLanguage"]) {
  const { title, titleAliases, season, episode, year, absoluteEpisode, mediaType = null, preferAnimeAudio: isAnime = false } = match;
  const mediaFiles = mainVideoFiles(download);
  if (!mediaFiles.length && download.ready) return -1;
  const haystack = `${download.name} ${mediaFiles.map((file) => file.name).join(" ")}`;
  if (mediaType && ![title, ...(titleAliases ?? [])].some(name => hasPlausibleMediaIntent(haystack, name, mediaType, year ?? null))) return -1;
  if (!language && !acceptsPlaybackLanguage(haystack, isAnime)) return -1;
  const scope = scopePatterns(season, episode, absoluteEpisode);
  const verifiedEpisode = season != null && episode != null && mediaFiles.some(file => matchesEpisodeFile(file.name, season, episode, absoluteEpisode, episodeName));
  const identityRequest = { title, titleAliases, year, mediaType: mediaType ?? "series", season, episode, absoluteEpisode, isAnime } as const;
  const complete = mediaType === "series" && verifiedEpisode ? completeSeriesTitle(download.name) : null;
  const identity = [download.name, ...mediaFiles.map((file) => mediaType === "movie" ? movieBasename(file.name) : file.name)]
    .map(value => evaluateReleaseIdentity(value, identityRequest)).find(decision => decision.accepted)
    ?? (complete ? evaluateReleaseIdentity(complete, { ...identityRequest, season: null }) : null);
  if (!identity?.accepted || scope.length && !verifiedEpisode && !scope.some((pattern) => pattern.test(haystack))) return -1;
  return 1_000 + (scope.length ? 500 : 0) + (year && identity.identity.year === year ? 100 : 0) + (download.ready ? 75 : 0) + (download.cached ? 25 : 0);
}
function mainVideoFiles(download: TorBoxDownload) {
  const video = download.files.filter(file => file.streamable && (file.mediaType?.startsWith("video/") || /\.(?:mkv|mp4|m4v|webm|avi|mov)$/i.test(file.name)));
  const main = video.filter(file => !/(?:^|[/\\ ._-])(?:sample|trailer|featurette|extras?|behind[ ._-]+the[ ._-]+scenes)(?:[/\\ ._-]|$)/i.test(file.name));
  return main;
}
function selectMediaFile(download: TorBoxDownload, season?: number | null, episode?: number | null, absoluteEpisode?: number | null, selection?: AcquisitionInput) {
  const media = mainVideoFiles(download).filter(file => !selection || allowedWatchFile(download, file, selection));
  const scope = scopePatterns(season, episode, absoluteEpisode);
  const exactEpisode = season != null && episode != null;
  const scoped = exactEpisode ? media.filter(file => matchesEpisodeFile(file.name, season, episode, absoluteEpisode, selection?.episodeName)) : scope.length ? media.filter((file) => scope.some((pattern) => pattern.test(file.name))) : [];
  // A pack's season range never certifies its files. Only one unnumbered video
  // may inherit an exact episode identity from the torrent name.
  if (exactEpisode && !scoped.length && !(media.length === 1 && mainVideoFiles(download).length === 1 && !hasEpisodeLabel(media[0].name) && matchesEpisodeFile(download.name, season, episode, absoluteEpisode, selection?.episodeName))) return undefined;
  return (scoped.length ? scoped : media).sort((left, right) => (selection ? streamingFit(`${download.name} ${right.name}`, right.size, normalizeStreamingProfile(selection.streamingProfile), { ...selection, individualFile: true, dynamicRange: dynamicRangeFileHint(download.name, right.name) }) - streamingFit(`${download.name} ${left.name}`, left.size, normalizeStreamingProfile(selection.streamingProfile), { ...selection, individualFile: true, dynamicRange: dynamicRangeFileHint(download.name, left.name) }) : 0) || (right.size ?? 0) - (left.size ?? 0))[0];
}
function scopePatterns(season?: number | null, episode?: number | null, absoluteEpisode?: number | null) {
  if (season === null || season === undefined) return [];
  const s = String(season).padStart(2, "0");
  if (episode === null || episode === undefined) return [new RegExp(`(?:^|[^a-z0-9])s0?${season}(?=e\\d|[^a-z0-9]|$)`, "i"), new RegExp(`(?:^|[^a-z0-9])season[ ._-]*0?${season}(?:[^a-z0-9]|$)`, "i")];
  return [new RegExp(`(?:^|[^a-z0-9])s0?${season}[ ._-]*e0?${episode}(?:[^a-z0-9]|$)`, "i"), new RegExp(`(?:^|[^0-9])0?${season}x0?${episode}(?:[^0-9]|$)`, "i"), new RegExp(`(?:^|[^a-z0-9])${s}${String(episode).padStart(2, "0")}(?:[^a-z0-9]|$)`, "i"), ...(Number.isInteger(absoluteEpisode) ? absoluteEpisodePatterns(absoluteEpisode!) : [])];
}



function allowedWatchFile(download: TorBoxDownload, file: TorBoxDownload["files"][number], input: AcquisitionInput, mapped = false) {
  const language = input.streamingProfile?.releaseLanguage;
  const knownEdition = input.manualLibraryVersions?.find(version => version.hash === download.hash && version.file_path === file.name)?.edition;
  const editionAllowed = !input.requestedEdition || (knownEdition && knownEdition !== "unknown" ? knownEdition === input.requestedEdition : fileEditionMatches(file.name, download.name, input.requestedEdition));
  if (language === "english" && ![download.name, file.name].every(name =>
    acceptsPlaybackLanguage(name, input.isAnime, language, input.title, input.episodeName))) return false;
  // Exact saved-file choices defer format/HDR acceptance to actual playback.
  // Automatic picks (including preferred-edition saved sources) keep their filters.
  return !input.rejectedVersionHashes?.includes(download.hash ?? "") && (mapped || movieFileMatches(download, file, input) && editionAllowed) && (Boolean(input.savedVersionId) || directFormatAllowed(file.name, input, download.name)) && !input.excludedSources?.includes(`/watch/${download.id}/${file.id}`) && !(file.size && input.excludedFileSizes?.includes(file.size)) && (Boolean(input.savedVersionId) || !input.hdrCapabilities || acceptsDynamicRange(dynamicRangeFileHint(download.name, file.name), input.streamingProfile?.hdrPreference, input.hdrCapabilities));
}

/** A collection matching one movie must never lend that identity to its other files. */
function movieFileMatches(download: TorBoxDownload, file: TorBoxDownload["files"][number], input: AcquisitionInput) {
  if (input.mediaType !== "movie") return true;
  const filename = movieBasename(file.name);
  if (evaluateReleaseIdentity(filename, input).accepted) return true;
  // Some single-film releases use a generic basename; named films must match themselves.
  const generic = /^(?:video|movie|film|main|feature|title|output)(?:[ ._-]*\d+)?$/i.test(filename);
  return generic && mainVideoFiles(download).length === 1 && evaluateReleaseIdentity(download.name, input).accepted;
}

function movieBasename(name: string) {
  return name.split(/[\\/]/).at(-1)!.replace(/\.(?:mkv|mp4|m4v|webm|avi|mov)$/i, "").replace(/^\d{1,3}[.)][ ._-]+/, "");
}

async function playbackSelection(input:AcquisitionInput, client: TorBoxClient = new TorBoxClient()):Promise<AcquisitionInput> {
  input = { ...input, directOnly: true };
  let preference=input.streamingProfile;
  if (!preference) {
    const assigned=await resolveSearchProfile(input.userId);
    const preset=STREAMING_PRESETS.find(preset=>preset.id===assigned.id)??STREAMING_PRESETS[1];
    preference=normalizeStreamingProfile({preset:preset.id,gbPerHour:preset.gbPerHour});
  }
  const streamingProfile=normalizeStreamingProfile(preference);
  // Reuse values an earlier selection (or the route) already read: every read is one
  // of the 50 subrequests Workers Free allows per request.
  const qualityWeights=input.qualityProfile?.id===streamingProfile.preset ? input.qualityProfile : await getPlaybackQuality(streamingProfile.preset);
  const preferConservativeFormats = (input.serverPlaybackSettings ?? await loadPlaybackSettings()).preferConservativeFormats;
  const item = input.directOnly ? versionItemKey(input) : null, scope = item ? await versionAccountScope() : null;
  const [rejectedVersions, replaced, titleAliases] = await Promise.all([
    item && scope ? input.versionRows ?? readVersions(scope, item) : [],
    serverStoreConfigured() ? replacedCuratedHashes(input) : [],
    input.titleAliases ?? lookupTitleAliases(input),
  ]);
  const rejectedVersionHashes = [...new Set([...replaced, ...rejectedVersions.filter(row => row.rejected).map(row => row.hash)])];
  const successfulVersionHashes = item && scope && input.deviceId && input.deviceProfile && !input.download ? await successfulVersions(scope, item, await playbackDeviceKey(input.deviceId, input.deviceProfile)) : [];
  const providerStreaming = Boolean(input.directOnly && !input.download && await client.supportsWebStreaming().catch(() => false));
  let manualVersions: SavedMediaVersion[] = [];
  let manualLibraryVersions: SavedMediaVersion[] = [];
  let requestedEdition = input.edition ?? input.requestedEdition;
  let preferredVersionId: string | undefined, preferredSourceHash: string | undefined;
  if (serverStoreConfigured() && input.tvdbId > 0 && (input.mediaType === "movie" || input.season != null && input.episode != null)) {
    try {
      const library = await listSavedMedia(input, input.savedVersionId);
      manualLibraryVersions = library.versions;
      const edition = input.savedVersionId ? library.versions[0]?.edition : input.edition ?? library.defaultEdition ?? (input.mediaType === "movie" ? "theatrical" : "unknown");
      requestedEdition = input.mediaType === "movie" && edition && edition !== "unknown" ? edition : null;
      manualVersions = input.savedVersionId ? library.versions : library.versions.filter(version => version.edition === edition);
      if (!input.savedVersionId && edition === library.defaultEdition) {
        preferredVersionId = library.defaultVersionId ?? undefined; preferredSourceHash = library.defaultSourceHash ?? undefined;
      }
    } catch (error) {
      if (input.savedVersionId || !(error instanceof SavedMediaError && error.missingMigration)) throw new AcquisitionError("Saved version preferences could not be checked. Try again shortly.", 503, "saved_version_unavailable");
      // An unapplied additive migration must not break ordinary playback.
    }
  }
  if (input.savedVersionId && !manualVersions.length) throw new AcquisitionError("This saved version no longer belongs to this movie or episode.", 404, "saved_version_missing");
  return {...input, titleAliases, requestedEdition, manualVersions, manualLibraryVersions, preferredVersionId, preferredSourceHash, providerStreaming, successfulVersionHashes, rejectedVersionHashes, preferConservativeFormats, streamingProfile,qualityWeights,qualityProfile:qualityWeights,versionRows:item && scope ? rejectedVersions : undefined};
}

/** TheTVDB's English aliases, from the same cached translation the title page reads.
 * Matching still works on the primary title alone when TheTVDB is slow or unavailable. */
async function lookupTitleAliases(input: AcquisitionInput): Promise<string[]> {
  if (!(input.tvdbId > 0)) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const translation = await Promise.race([
      new TvdbClient().englishTranslation(input.mediaType, input.tvdbId),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 2500); }),
    ]);
    return englishTitleAliases(input.title, translation);
  } catch { return []; }
  finally { if (timer !== undefined) clearTimeout(timer); }
}

/** Rank conservative format hints without promising actual codec compatibility. */
function directCandidateHint(name: string) {
  return downloadCompatibilityHint(name) * 10 + (/\baac\b/i.test(name) ? 2 : 0) + (/\bmp4\b/i.test(name) ? 1 : 0);
}

/** Prefer original delivery, then remuxing, before asking TorBox to convert video. */
function cachedDeliveryPriority(fileName: string, releaseName: string, input: AcquisitionInput) {
  if (!input.directOnly || !input.deviceProfile || input.download) return 0;
  if (directFormatAllowed(fileName, { ...input, providerStreaming: false }, releaseName)) return 3;
  const codec = videoCodecHint(fileName) ?? videoCodecHint(releaseName);
  if (!codec) return 1;
  return input.deviceProfile.directPlayProfiles.some(profile => profile.videoCodecs.includes(codec)) ? 2 : 0;
}

/** Several queries can search the same source; one answer from it is enough. */
function dedupeProviders(providers: SearchProviderStatus[]) {
  const byId = new Map<string, SearchProviderStatus>();
  for (const provider of providers) {
    const previous = byId.get(provider.id);
    if (!previous || previous.status === "failed" && provider.status === "ok") byId.set(provider.id, provider);
  }
  return [...byId.values()];
}
