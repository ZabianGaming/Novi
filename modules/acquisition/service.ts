import { IndexerClient, IndexerClientError } from "../indexers/client";
import { searchConfiguredIndexers } from "../indexers/search";
import { resolveIndexerConfigurations } from "../indexers/store";
import type { NormalizedIndexerResult } from "../indexers/types";
import { TorBoxClient, TorBoxClientError, type TorBoxDownload } from "../torbox/client";
import { getRuntimeBindings } from "../runtime";
import { ensureNoviSchema } from "../persistence";
import { resolveNativeSource } from "../indexers/native";
import { isBrowserCompatibleDownload, rankBrowserCandidates } from "./playback-profile";
import { getLocalLibraryConfiguration } from "../library/config";
import { LocalLibraryClient, type LocalImportJob } from "../library/client";

export interface AcquisitionInput { tvdbId: number; mediaType: "series" | "movie"; title: string; year: string | null; imdbId?: string | null; season?: number | null; episode?: number | null; scope: string; query: string; }
export interface WatchState { state: "ready" | "preparing" | "missing" | "incompatible"; streamHref?: string; progress?: number; detail: string; }
interface AcquisitionRow { id: string; tvdb_id: number; media_type: string; title: string; scope: string; query: string; mode: string; state: string; provider_id: string | null; release_title: string | null; torbox_job_id: string | null; torrent_id: number | null; file_id: number | null; storage_key: string | null; detail: string | null; created_at: string; updated_at: string; }

export class AcquisitionError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); this.name = "AcquisitionError"; }
}

export async function startWatch(input: AcquisitionInput) {
  const local = await findLocalAsset(input);
  if (local) return { state: "ready" as const, streamHref: `/watch/local/${local.id}`, progress: 1, detail: "Ready to stream from the Novi library." };
  const current = await inspectWatch(input.title, null, input.season, input.episode);
  if (current.state === "ready") return current;
  const submitted = await submitBestTorrent(input, false);
  return { state: "preparing" as const, detail: submitted.detail, jobId: submitted.jobId, providerName: submitted.candidate.providerName, releaseTitle: submitted.candidate.title };
}

export async function inspectWatch(title: string, jobId?: string | null, season?: number | null, episode?: number | null): Promise<WatchState> {
  const downloads = await new TorBoxClient().listDownloads();
  const match = jobId ? downloads.find((item) => String(item.id) === jobId) ?? findDownload(downloads, title, season, episode) : findDownload(downloads, title, season, episode);
  if (!match) return { state: "missing", detail: "No matching TorBox download exists yet." };
  if (!isBrowserCompatibleDownload(match)) return { state: jobId ? "incompatible" : "missing", detail: "That release uses a container, video codec, or audio codec that web and mobile players cannot reliably decode." };
  const file = largestMediaFile(match);
  if (match.ready && file) return { state: "ready", streamHref: `/watch/${match.id}/${file.id}`, progress: 1, detail: "Ready to stream from TorBox." };
  return { state: "preparing", progress: match.progress, detail: `TorBox is preparing ${match.name}.` };
}

export async function startLibraryRequest(input: AcquisitionInput) {
  const database = databaseBinding();
  if (!database) throw new AcquisitionError("Persistent request storage is unavailable.", 503, "request_storage_unavailable");
  if (!getLocalLibraryConfiguration().configured && !mediaBinding()) throw new AcquisitionError("Library storage is unavailable in this runtime.", 503, "library_storage_unavailable");
  await ensureNoviSchema(database);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await database.prepare("INSERT INTO acquisitions (id, tvdb_id, media_type, title, scope, query, mode, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'library', 'searching', ?, ?)").bind(id, input.tvdbId, input.mediaType, input.title, input.scope, input.query, now, now).run();
  try {
    const submitted = await submitBestTorrent(input, false);
    await database.prepare("UPDATE acquisitions SET state = 'preparing', provider_id = ?, release_title = ?, torbox_job_id = ?, detail = ?, updated_at = ? WHERE id = ?").bind(submitted.candidate.providerId, submitted.candidate.title, submitted.jobId, submitted.detail, new Date().toISOString(), id).run();
    return { id, state: "preparing" as const, detail: "Request accepted. TorBox is preparing the selected release for library import." };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Acquisition failed.";
    await database.prepare("UPDATE acquisitions SET state = 'failed', detail = ?, updated_at = ? WHERE id = ?").bind(detail, new Date().toISOString(), id).run();
    throw error;
  }
}

export async function progressLibraryRequest(id: string) {
  const database = databaseBinding();
  const media = mediaBinding();
  const local = getLocalLibraryConfiguration();
  if (!database || (!local.configured && !media)) throw new AcquisitionError("Library storage is unavailable in this runtime.", 503, "library_storage_unavailable");
  await ensureNoviSchema(database);
  const row = await database.prepare("SELECT * FROM acquisitions WHERE id = ? AND mode = 'library'").bind(id).first<AcquisitionRow>();
  if (!row) throw new AcquisitionError("Request not found.", 404, "request_not_found");
  if (row.state === "stored") return publicRequest(row, 1);
  if (row.state === "failed" && !row.torbox_job_id) return publicRequest(row, null);
  const downloads = await new TorBoxClient().listDownloads();
  const match = downloads.find((item) => String(item.id) === row.torbox_job_id) ?? findDownload(downloads, row.release_title || row.title);
  if (!match) return publicRequest({ ...row, detail: "Waiting for TorBox to register the selected release." }, 0);
  const file = largestMediaFile(match);
  if (!match.ready || !file) {
    await database.prepare("UPDATE acquisitions SET state = 'preparing', torrent_id = ?, detail = ?, updated_at = ? WHERE id = ?").bind(match.id, `TorBox is preparing ${match.name}.`, new Date().toISOString(), id).run();
    return { ...publicRequest(row, match.progress), state: "preparing", detail: `TorBox is preparing ${match.name}.` };
  }
  await database.prepare("UPDATE acquisitions SET state = 'importing', torrent_id = ?, file_id = ?, detail = 'Copying the ready file into the Novi library.', updated_at = ? WHERE id = ?").bind(match.id, file.id, new Date().toISOString(), id).run();
  try {
    const source = await new TorBoxClient().getStreamSource(match.id, file.id);
    if (local.configured) {
      const job = await new LocalLibraryClient().import({ id, sourceUrl: source.url, mediaType: row.media_type === "series" ? "series" : "movie", tvdbId: row.tvdb_id, fileName: safePath(file.name) });
      if (job.state === "failed") throw new AcquisitionError(job.detail || "Local library verification failed.", 502, "library_import_failed");
      if (job.state !== "stored") {
        const progress = job.total && job.bytes !== undefined ? Math.min(0.99, job.bytes / job.total) : match.progress;
        const detail = job.detail || (job.state === "probing" ? "Verifying media streams." : "Copying the ready file into the Novi library.");
        await database.prepare("UPDATE acquisitions SET state = 'importing', detail = ?, updated_at = ? WHERE id = ?").bind(detail, new Date().toISOString(), id).run();
        return { id, state: "importing" as const, progress, detail, title: row.title, scope: row.scope };
      }
      await persistLocalAsset(database, row, file.name, source.mediaType, job);
      const detail = "Verified and saved to the Novi library.";
      await database.prepare("UPDATE acquisitions SET state = 'stored', storage_key = ?, detail = ?, updated_at = ? WHERE id = ?").bind(`local:${id}`, detail, new Date().toISOString(), id).run();
      return { id, state: "stored" as const, progress: 1, detail };
    }
    if (!media) throw new AcquisitionError("Library storage is unavailable in this runtime.", 503, "library_storage_unavailable");
    const response = await fetch(source.url, { redirect: "manual", signal: AbortSignal.timeout(6 * 60 * 60 * 1_000) });
    if (response.status >= 300 && response.status < 400) throw new AcquisitionError("TorBox returned an unexpected library-file redirect.", 502, "library_source_redirect_blocked");
    if (!response.ok || !response.body) throw new AcquisitionError("TorBox could not provide the library file.", 502, "library_source_unavailable");
    const storageKey = `${row.media_type}/${row.tvdb_id}/${id}/${safePath(file.name)}`;
    await media.put(storageKey, response.body, { httpMetadata: { contentType: source.mediaType || "application/octet-stream" }, customMetadata: { title: row.title, tvdbId: String(row.tvdb_id), scope: row.scope } });
    const detail = "Saved to Novi library storage.";
    await database.prepare("UPDATE acquisitions SET state = 'stored', storage_key = ?, detail = ?, updated_at = ? WHERE id = ?").bind(storageKey, detail, new Date().toISOString(), id).run();
    return { id, state: "stored" as const, progress: 1, detail };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Library import failed.";
    await database.prepare("UPDATE acquisitions SET state = 'failed', detail = ?, updated_at = ? WHERE id = ?").bind(detail, new Date().toISOString(), id).run();
    throw error;
  }
}

async function findLocalAsset(input: AcquisitionInput) {
  const database = databaseBinding();
  if (!database || !getLocalLibraryConfiguration().configured) return null;
  await ensureNoviSchema(database);
  return database.prepare("SELECT id FROM acquisitions WHERE tvdb_id = ? AND media_type = ? AND scope = ? AND mode = 'library' AND state = 'stored' AND storage_key LIKE 'local:%' ORDER BY updated_at DESC LIMIT 1")
    .bind(input.tvdbId, input.mediaType, input.scope).first<{ id: string }>();
}

async function persistLocalAsset(database: D1Database, row: AcquisitionRow, fileName: string, contentType: string | null, job: LocalImportJob) {
  const now = new Date().toISOString();
  const probe = job.probe;
  await database.batch([
    database.prepare("INSERT OR REPLACE INTO media_assets (id, tvdb_id, media_type, scope, state, duration, container, checksum, created_at, updated_at) VALUES (?, ?, ?, ?, 'stored', ?, ?, ?, ?, ?)").bind(row.id, row.tvdb_id, row.media_type, row.scope, probe?.duration ?? null, probe?.format ?? null, job.checksum ?? null, row.created_at, now),
    database.prepare("INSERT OR REPLACE INTO media_files (id, asset_id, storage_kind, storage_key, file_name, size, media_type, created_at) VALUES (?, ?, 'local', ?, ?, ?, ?, ?)").bind(`${row.id}:file`, row.id, row.id, safePath(fileName), job.bytes ?? null, contentType || "application/octet-stream", now),
    ...(probe?.streams || []).map((stream) => database.prepare("INSERT OR REPLACE INTO media_streams (id, asset_id, stream_index, codec_type, codec_name, profile, channels, channel_layout, width, height) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(`${row.id}:${stream.index}`, row.id, stream.index, stream.codecType, stream.codecName, stream.profile, stream.channels, stream.channelLayout, stream.width, stream.height)),
  ]);
}

async function submitBestTorrent(input: AcquisitionInput, cachedOnly: boolean) {
  const response = await searchConfiguredIndexers(input.query, { imdbId: input.imdbId, mediaType: input.mediaType, season: input.season, episode: input.episode });
  const relevant = response.results.filter((item) => item.protocol !== "newznab" && item.sourceUrl && isRelevantCandidate(item, input));
  const candidate = rankBrowserCandidates(relevant)[0];
  if (!candidate?.sourceUrl) throw new AcquisitionError(relevant.length ? "Indexers found releases, but all advertised a container, video codec, or audio codec that web and mobile players cannot reliably decode." : "No downloadable torrent candidate was returned by the configured indexers.", 404, relevant.length ? "no_browser_compatible_candidate" : "no_acquisition_candidate");
  try {
    const source = candidate.protocol === "native"
      ? await resolveNativeSource(candidate.providerId, candidate.sourceUrl)
      : await resolveConfiguredSource(candidate.providerId, candidate.sourceUrl);
    const torbox = new TorBoxClient();
    const job = source.magnet ? await torbox.createTorrent(source.magnet, cachedOnly) : await torbox.createTorrentFile(source.file!, source.filename || "release.torrent", cachedOnly);
    return { ...job, candidate };
  } catch (error) {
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

function isRelevantCandidate(candidate: NormalizedIndexerResult, input: AcquisitionInput) {
  const release = normalize(candidate.title).split(" ");
  const required = normalize(input.title).split(" ").filter(Boolean);
  if (!required.length || !required.every((word) => release.includes(word))) return false;
  const scope = input.query.match(/\bS\d{1,2}(?:E\d{1,3})?\b/i)?.[0].toLowerCase();
  if (scope && !candidate.title.toLowerCase().replace(/[^a-z0-9]+/g, "").includes(scope)) return false;
  const releaseYears: string[] = candidate.title.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  return !input.year || !releaseYears.length || releaseYears.includes(input.year);
}
function normalize(value: string) { return value.toLowerCase().replace(/\b(19|20)\d{2}\b/g, "").replace(/[^a-z0-9]+/g, " ").trim(); }
function findDownload(downloads: TorBoxDownload[], title: string, season?: number | null, episode?: number | null) {
  const words = normalize(title);
  if (words.length <= 1) return undefined;
  const scope = season === null || season === undefined ? null : `s${String(season).padStart(2, "0")}${episode === null || episode === undefined ? "" : `e${String(episode).padStart(2, "0")}`}`;
  return downloads.find((item) => isBrowserCompatibleDownload(item) && normalize(item.name).includes(words) && (!scope || item.name.toLowerCase().replace(/[^a-z0-9]+/g, "").includes(scope)));
}
function largestMediaFile(download: TorBoxDownload) { return download.files.filter((file) => file.streamable).sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0]; }
function databaseBinding(): D1Database | null { return getRuntimeBindings().DB || null; }
function mediaBinding(): R2Bucket | null { return getRuntimeBindings().MEDIA || null; }
function safePath(value: string) { return value.replace(/[^a-z0-9._ -]+/gi, "_").slice(-180) || "media.bin"; }
function publicRequest(row: AcquisitionRow, progress: number | null) { return { id: row.id, state: row.state, progress, detail: row.detail || "Request is being processed.", title: row.title, scope: row.scope }; }
