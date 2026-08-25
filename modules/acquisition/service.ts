import { IndexerClient, IndexerClientError } from "../indexers/client";
import { searchConfiguredIndexers } from "../indexers/search";
import { resolveIndexerConfigurations } from "../indexers/store";
import type { NormalizedIndexerResult } from "../indexers/types";
import { TorBoxClient, TorBoxClientError, type TorBoxDownload } from "../torbox/client";
import { getRuntimeBindings } from "../runtime";
import { ensureNoviSchema } from "../persistence";
import { resolveNativeSource } from "../indexers/native";
import { isBrowserCompatibleName, rankBrowserCandidates } from "./playback-profile";
import { selectSeasonFiles } from "./season-files";
import { rollUpChildren } from "./children";
import { getLocalLibraryConfiguration } from "../library/config";
import { LocalLibraryClient, type LocalImportJob } from "../library/client";
import { getLibrarySettings } from "../library/settings";
import { renderLibraryPath } from "../library/layout";
import { nextAttemptAt, selectRunnable } from "./queue";

export interface AcquisitionInput { tvdbId: number; mediaType: "series" | "movie"; title: string; year: string | null; imdbId?: string | null; season?: number | null; episode?: number | null; scope: string; query: string; }
export interface WatchState { state: "ready" | "preparing" | "missing" | "incompatible"; streamHref?: string; jobId?: string; progress?: number; detail: string; }
interface AcquisitionRow { id: string; tvdb_id: number; media_type: string; title: string; scope: string; query: string; mode: string; state: string; provider_id: string | null; release_title: string | null; torbox_job_id: string | null; torrent_id: number | null; file_id: number | null; storage_key: string | null; detail: string | null; created_at: string; updated_at: string; }

export class AcquisitionError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); this.name = "AcquisitionError"; }
}

export async function startWatch(input: AcquisitionInput) {
  const local = await findLocalAsset(input);
  if (local) return { state: "ready" as const, streamHref: `/watch/local/${local.id}`, progress: 1, detail: "Ready to stream from the Novi library." };
  const current = await inspectWatch(input.title, null, input.season, input.episode, input.year, input.mediaType);
  if (current.state !== "missing") return current;
  const submitted = await submitBestTorrent(input, false);
  return { state: "preparing" as const, detail: submitted.detail, jobId: submitted.jobId, providerName: submitted.candidate.providerName, releaseTitle: submitted.candidate.title };
}

export async function inspectWatch(title: string, jobId?: string | null, season?: number | null, episode?: number | null, year?: string | null, mediaType?: "series" | "movie" | null): Promise<WatchState> {
  const downloads = await new TorBoxClient().listDownloads();
  const matchingYear = mediaType === "movie" ? year : null;
  const match = jobId ? downloads.find((item) => String(item.id) === jobId) ?? findDownload(downloads, title, season, episode, matchingYear) : findDownload(downloads, title, season, episode, matchingYear);
  if (!match) return { state: "missing", detail: "No matching TorBox download exists yet." };
  const file = selectMediaFile(match, season, episode);
  if (match.ready && file) {
    const compatible = isBrowserCompatibleName(`${match.name} ${file.name}`);
    return { state: "ready", streamHref: `/watch/${match.id}/${file.id}${compatible ? "" : "?delivery=hls"}`, progress: 1, detail: compatible ? "Ready to stream from TorBox." : "Ready through Novi compatible streaming." };
  }
  return { state: "preparing", jobId: String(match.id), progress: match.progress, detail: `Reusing the matching TorBox download. TorBox is preparing ${match.name}.` };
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
    const existing = input.mediaType === "movie" || input.season !== null && input.season !== undefined
      ? findDownload(await new TorBoxClient().listDownloads(), input.title, input.season, input.episode, input.mediaType === "movie" ? input.year : null)
      : null;
    if (existing) {
      const detail = existing.ready ? "Using the matching ready TorBox release for library import." : "Using the matching in-progress TorBox download for library import.";
      await database.prepare("UPDATE acquisitions SET state = 'preparing', provider_id = 'torbox-existing', release_title = ?, torbox_job_id = ?, detail = ?, updated_at = ? WHERE id = ?").bind(existing.name, String(existing.id), detail, new Date().toISOString(), id).run();
      return { id, state: "preparing" as const, detail };
    }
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
  const requestScope = scopeFromQuery(row.query);
  const file = selectMediaFile(match, requestScope.season, requestScope.episode);
  if (!match.ready || !file) {
    await database.prepare("UPDATE acquisitions SET state = 'preparing', torrent_id = ?, detail = ?, updated_at = ? WHERE id = ?").bind(match.id, `TorBox is preparing ${match.name}.`, new Date().toISOString(), id).run();
    return { ...publicRequest(row, match.progress), state: "preparing", detail: `TorBox is preparing ${match.name}.` };
  }
  // A season keeps every episode as its own asset. A pack with no recognizable
  // episode names falls through to the single-file path so a mislabeled release
  // still imports something rather than failing outright.
  if (local.configured && requestScope.season !== null && requestScope.episode === null) {
    const episodes = selectSeasonFiles(match.files, requestScope.season);
    if (episodes.length) {
      await database.prepare("UPDATE acquisitions SET state = 'importing', torrent_id = ?, detail = ?, updated_at = ? WHERE id = ?").bind(match.id, `Importing ${episodes.length} episodes into the Novi library.`, new Date().toISOString(), id).run();
      return progressSeasonImport(database, row, match, requestScope.season, episodes);
    }
  }
  await database.prepare("UPDATE acquisitions SET state = 'importing', torrent_id = ?, file_id = ?, detail = 'Copying the ready file into the Novi library.', updated_at = ? WHERE id = ?").bind(match.id, file.id, new Date().toISOString(), id).run();
  try {
    const source = await new TorBoxClient().getStreamSource(match.id, file.id);
    if (local.configured) {
      const { layout } = await getLibrarySettings();
      const relativePath = renderLibraryPath(layout, { mediaType: row.media_type === "series" ? "series" : "movie", title: row.title, year: yearFromRow(row), season: requestScope.season, episode: requestScope.episode, episodeTitle: null, tvdbId: row.tvdb_id, sourceFileName: file.name });
      const job = await new LocalLibraryClient().import({ id, sourceUrl: source.url, mediaType: row.media_type === "series" ? "series" : "movie", tvdbId: row.tvdb_id, fileName: safePath(file.name), relativePath });
      if (job.state === "failed") throw new AcquisitionError(job.detail || "Local library verification failed.", 502, "library_import_failed");
      if (job.state !== "stored") {
        const progress = job.total && job.bytes !== undefined ? Math.min(0.99, job.bytes / job.total) : match.progress;
        const detail = job.detail || (job.state === "probing" ? "Verifying media streams." : "Copying the ready file into the Novi library.");
        await database.prepare("UPDATE acquisitions SET state = 'importing', detail = ?, updated_at = ? WHERE id = ?").bind(detail, new Date().toISOString(), id).run();
        return { id, state: "importing" as const, progress, detail, title: row.title, scope: row.scope };
      }
      await persistLocalAsset(database, row, { assetId: id, scope: row.scope, seasonNumber: requestScope.season, episodeNumber: requestScope.episode, relativePath }, file.name, source.mediaType, job);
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

/**
 * Queue one kept target for download. Safe to call repeatedly: an already
 * stored asset or an already live acquisition short-circuits, so the tick can
 * reconcile every policy on every pass without piling up duplicate work.
 */
export async function enqueueRetention(policy: { tvdbId: number; mediaType: "movie" | "series"; scope: "title" | "season"; seasonNumber: number | null; title: string; year: string | null; imdbId: string | null }) {
  const database = databaseBinding();
  if (!database) throw new AcquisitionError("Persistent request storage is unavailable.", 503, "request_storage_unavailable");
  await ensureNoviSchema(database);
  const scope = policy.scope === "season" ? `season ${policy.seasonNumber}` : "title";
  const suffix = policy.scope === "season" ? ` S${String(policy.seasonNumber).padStart(2, "0")}` : "";
  const stored = await database.prepare("SELECT id FROM media_assets WHERE tvdb_id = ? AND media_type = ? AND scope = ? AND state = 'stored' LIMIT 1").bind(policy.tvdbId, policy.mediaType, scope).first<{ id: string }>();
  if (stored) return { enqueued: 0 };
  const live = await database.prepare("SELECT id FROM acquisitions WHERE tvdb_id = ? AND media_type = ? AND scope = ? AND mode = 'library' AND state IN ('searching', 'preparing', 'importing') LIMIT 1").bind(policy.tvdbId, policy.mediaType, scope).first<{ id: string }>();
  if (live) return { enqueued: 0 };
  const now = new Date().toISOString();
  await database.prepare("INSERT INTO acquisitions (id, tvdb_id, media_type, title, scope, query, mode, state, attempts, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'library', 'searching', 0, ?, ?)")
    .bind(crypto.randomUUID(), policy.tvdbId, policy.mediaType, policy.title, scope, `${policy.title}${suffix}`, now, now).run();
  return { enqueued: 1 };
}

/**
 * One pass of the server-side library queue: reconcile retention policies into
 * acquisitions, then advance a bounded batch of them. Called by the media
 * worker on a timer, so downloads never depend on a browser being open.
 */
export async function runAcquisitionTick() {
  const database = databaseBinding();
  if (!database) return { reconciled: 0, advanced: 0, active: 0, failed: 0, verified: 0 };
  await ensureNoviSchema(database);
  const { concurrency } = await getLibrarySettings();
  const now = Date.now();
  // Verify before reconciling, so a file that vanished under a changed base is
  // re-queued in the same pass rather than a tick later.
  let verified = 0;
  if (getLocalLibraryConfiguration().configured) {
    const stale = await database.prepare("SELECT id FROM media_assets WHERE state = 'stored' ORDER BY ifnull(verified_at, '') ASC LIMIT 50").all<{ id: string }>();
    if (stale.results.length) {
      try {
        const { results } = await new LocalLibraryClient().verifyAssets(stale.results.map((asset) => asset.id));
        const stamp = new Date().toISOString();
        await database.batch(results.map((result) => database.prepare("UPDATE media_assets SET state = ?, verified_at = ? WHERE id = ?").bind(result.exists ? "stored" : "missing", stamp, result.id)));
        verified = results.length;
      } catch { /* The worker may be restarting; the next tick retries. */ }
    }
  }
  let reconciled = 0;
  const kept = await database.prepare("SELECT tvdb_id AS tvdbId, media_type AS mediaType, scope, season_number AS seasonNumber, title, year, imdb_id AS imdbId FROM retention_policies WHERE keep = 1").all<Record<string, unknown>>();
  for (const row of kept.results) {
    const policy = { tvdbId: Number(row.tvdbId), mediaType: row.mediaType === "series" ? "series" as const : "movie" as const, scope: row.scope === "season" ? "season" as const : "title" as const, seasonNumber: row.seasonNumber === null ? null : Number(row.seasonNumber), title: String(row.title), year: row.year === null ? null : String(row.year), imdbId: row.imdbId === null ? null : String(row.imdbId) };
    try { reconciled += (await enqueueRetention(policy)).enqueued; } catch { /* One unenqueueable policy must not stop the rest. */ }
  }
  const live = await database.prepare("SELECT id, state, next_attempt_at FROM acquisitions WHERE mode = 'library' AND state IN ('searching', 'preparing', 'importing') ORDER BY created_at ASC LIMIT 50").all<{ id: string; state: string; next_attempt_at: string | null }>();
  let advanced = 0; let failed = 0;
  for (const row of selectRunnable(live.results, concurrency, now)) {
    try { await progressLibraryRequest(row.id); advanced += 1; }
    catch (error) { failed += 1; await bumpAttempts(database, row.id, error instanceof Error ? error.message : "Acquisition failed.", now); }
  }
  return { reconciled, advanced, active: live.results.length, failed, verified };
}

/** Record a failure and either schedule a retry or park the acquisition. */
async function bumpAttempts(database: D1Database, id: string, detail: string, now: number) {
  const row = await database.prepare("SELECT attempts FROM acquisitions WHERE id = ?").bind(id).first<{ attempts: number }>();
  const attempts = (row?.attempts ?? 0) + 1;
  const retryAt = nextAttemptAt(attempts, now);
  await database.prepare("UPDATE acquisitions SET attempts = ?, next_attempt_at = ?, state = ?, detail = ?, updated_at = ? WHERE id = ?")
    .bind(attempts, retryAt, retryAt ? "preparing" : "failed", detail, new Date(now).toISOString(), id).run();
  return retryAt;
}

async function findLocalAsset(input: AcquisitionInput) {
  const database = databaseBinding();
  if (!database || !getLocalLibraryConfiguration().configured) return null;
  await ensureNoviSchema(database);
  return database.prepare("SELECT a.id FROM media_assets a INNER JOIN media_files f ON f.asset_id = a.id AND f.storage_kind = 'local' WHERE a.tvdb_id = ? AND a.media_type = ? AND a.scope = ? AND a.state = 'stored' ORDER BY a.updated_at DESC LIMIT 1")
    .bind(input.tvdbId, input.mediaType, input.scope).first<{ id: string }>();
}

interface AssetIdentity { assetId: string; scope: string; seasonNumber: number | null; episodeNumber: number | null; relativePath: string }

/**
 * Record one stored file. `storage_key` holds the path relative to the media
 * type's base, never an absolute path, so a base change is picked up simply by
 * resolving against the current one.
 */
async function persistLocalAsset(database: D1Database, row: AcquisitionRow, identity: AssetIdentity, fileName: string, contentType: string | null, job: LocalImportJob) {
  const now = new Date().toISOString();
  const probe = job.probe;
  const { assetId } = identity;
  await database.batch([
    database.prepare("INSERT OR REPLACE INTO media_assets (id, tvdb_id, media_type, scope, state, duration, container, checksum, acquisition_id, season_number, episode_number, verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'stored', ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(assetId, row.tvdb_id, row.media_type, identity.scope, probe?.duration ?? null, probe?.format ?? null, job.checksum ?? null, row.id, identity.seasonNumber, identity.episodeNumber, now, row.created_at, now),
    database.prepare("INSERT OR REPLACE INTO media_files (id, asset_id, storage_kind, storage_key, file_name, size, media_type, created_at) VALUES (?, ?, 'local', ?, ?, ?, ?, ?)").bind(`${assetId}:file`, assetId, identity.relativePath, safePath(fileName), job.bytes ?? null, contentType || "application/octet-stream", now),
    ...(probe?.streams || []).map((stream) => database.prepare("INSERT OR REPLACE INTO media_streams (id, asset_id, stream_index, codec_type, codec_name, profile, channels, channel_layout, width, height) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(`${assetId}:${stream.index}`, assetId, stream.index, stream.codecType, stream.codecName, stream.profile, stream.channels, stream.channelLayout, stream.width, stream.height)),
  ]);
}

/** Record an episode that is still transferring, so the page can show it as pending. */
async function upsertPendingAsset(database: D1Database, row: AcquisitionRow, identity: AssetIdentity, state: "importing" | "failed") {
  const now = new Date().toISOString();
  await database.prepare("INSERT INTO media_assets (id, tvdb_id, media_type, scope, state, acquisition_id, season_number, episode_number, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at")
    .bind(identity.assetId, row.tvdb_id, row.media_type, identity.scope, state, row.id, identity.seasonNumber, identity.episodeNumber, now, now).run();
}

/**
 * Import a season pack as one asset per episode. The worker keeps its
 * one-job-one-file contract, so resume, verification, and atomic promotion all
 * work unchanged; this simply creates several jobs instead of one.
 */
async function progressSeasonImport(database: D1Database, row: AcquisitionRow, match: TorBoxDownload, season: number, episodes: Array<{ episodeNumber: number; file: { id: number; name: string } }>) {
  const { layout } = await getLibrarySettings();
  const client = new LocalLibraryClient();
  const torbox = new TorBoxClient();
  const states: string[] = [];
  for (const { episodeNumber, file } of episodes) {
    const scope = `season ${season}, episode ${episodeNumber}`;
    const existing = await database.prepare("SELECT id, state FROM media_assets WHERE tvdb_id = ? AND media_type = ? AND scope = ? LIMIT 1").bind(row.tvdb_id, row.media_type, scope).first<{ id: string; state: string }>();
    if (existing?.state === "stored") { states.push("stored"); continue; }
    const assetId = existing?.id ?? crypto.randomUUID();
    const relativePath = renderLibraryPath(layout, { mediaType: "series", title: row.title, year: yearFromRow(row), season, episode: episodeNumber, episodeTitle: null, tvdbId: row.tvdb_id, sourceFileName: file.name });
    const identity: AssetIdentity = { assetId, scope, seasonNumber: season, episodeNumber, relativePath };
    try {
      const source = await torbox.getStreamSource(match.id, file.id);
      const job = await client.import({ id: assetId, sourceUrl: source.url, mediaType: "series", tvdbId: row.tvdb_id, fileName: safePath(file.name), relativePath });
      if (job.state === "stored") { await persistLocalAsset(database, row, identity, file.name, source.mediaType, job); states.push("stored"); }
      else { await upsertPendingAsset(database, row, identity, job.state === "failed" ? "failed" : "importing"); states.push(job.state === "failed" ? "failed" : "importing"); }
    } catch { await upsertPendingAsset(database, row, identity, "failed"); states.push("failed"); }
  }
  const summary = rollUpChildren(states);
  const detail = summary.state === "stored" ? `Stored ${summary.stored} of ${episodes.length} episodes in the Novi library.`
    : summary.state === "failed" ? "Every episode in this season failed to import."
    : `Importing ${episodes.length} episodes. ${summary.stored} done.`;
  await database.prepare("UPDATE acquisitions SET state = ?, torrent_id = ?, detail = ?, updated_at = ? WHERE id = ?").bind(summary.state, match.id, detail, new Date().toISOString(), row.id).run();
  return { id: row.id, state: summary.state, progress: episodes.length ? summary.stored / episodes.length : 0, detail, title: row.title, scope: row.scope };
}

async function submitBestTorrent(input: AcquisitionInput, cachedOnly: boolean) {
  const response = await searchConfiguredIndexers(input.query, { imdbId: input.imdbId, mediaType: input.mediaType, season: input.season, episode: input.episode });
  const relevant = response.results.filter((item) => item.protocol !== "newznab" && item.sourceUrl && isRelevantCandidate(item, input));
  const candidate = rankBrowserCandidates(relevant)[0];
  if (!candidate?.sourceUrl) throw new AcquisitionError("No downloadable torrent candidate was returned by the configured indexers.", 404, "no_acquisition_candidate");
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
function findDownload(downloads: TorBoxDownload[], title: string, season?: number | null, episode?: number | null, year?: string | null) {
  return downloads.map((download) => ({ download, score: downloadMatchScore(download, title, season, episode, year) }))
    .filter((match) => match.score >= 0)
    .sort((left, right) => right.score - left.score)[0]?.download;
}
function downloadMatchScore(download: TorBoxDownload, title: string, season?: number | null, episode?: number | null, year?: string | null) {
  const mediaFiles = download.files.filter((file) => file.streamable);
  if (!mediaFiles.length) return -1;
  const haystack = `${download.name} ${mediaFiles.map((file) => file.name).join(" ")}`;
  const required = titleTokens(title);
  const available = new Set(titleTokens(haystack));
  const compactTitle = normalize(title).replace(/ /g, "");
  const compactHaystack = normalize(haystack).replace(/ /g, "");
  const matched = required.filter((token) => available.has(token)).length;
  if (!compactTitle || (!compactHaystack.includes(compactTitle) && (!required.length || matched / required.length < 0.8 || required.length - matched > 1))) return -1;
  const scope = scopePatterns(season, episode);
  if (scope.length && !scope.some((pattern) => pattern.test(haystack))) return -1;
  const releaseYears: string[] = haystack.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  if (year && releaseYears.length && !releaseYears.includes(year)) return -1;
  return (compactHaystack.includes(compactTitle) ? 1_000 : matched * 100) + (scope.length ? 500 : 0) + (year && releaseYears.includes(year) ? 100 : 0) + (download.ready ? 75 : 0) + (download.cached ? 25 : 0);
}
function selectMediaFile(download: TorBoxDownload, season?: number | null, episode?: number | null) {
  const media = download.files.filter((file) => file.streamable);
  const scope = scopePatterns(season, episode);
  const scoped = scope.length ? media.filter((file) => scope.some((pattern) => pattern.test(file.name))) : [];
  return (scoped.length ? scoped : media).sort((left, right) => (right.size ?? 0) - (left.size ?? 0))[0];
}
function scopePatterns(season?: number | null, episode?: number | null) {
  if (season === null || season === undefined) return [];
  const s = String(season).padStart(2, "0");
  if (episode === null || episode === undefined) return [new RegExp(`(?:^|[^a-z0-9])s0?${season}(?:[^a-z0-9]|$)`, "i"), new RegExp(`(?:^|[^a-z0-9])season[ ._-]*0?${season}(?:[^a-z0-9]|$)`, "i")];
  return [new RegExp(`(?:^|[^a-z0-9])s0?${season}[ ._-]*e0?${episode}(?:[^a-z0-9]|$)`, "i"), new RegExp(`(?:^|[^0-9])0?${season}x0?${episode}(?:[^0-9]|$)`, "i"), new RegExp(`(?:^|[^a-z0-9])${s}${String(episode).padStart(2, "0")}(?:[^a-z0-9]|$)`, "i")];
}
const TITLE_STOP_WORDS = new Set(["a", "an", "and", "of", "the"]);
function titleTokens(value: string) { return normalize(value).split(" ").filter((token) => token.length > 1 && !TITLE_STOP_WORDS.has(token)); }
function yearFromRow(row: AcquisitionRow) { return row.title.match(/\b((?:19|20)\d{2})\b/)?.[1] ?? null; }
function scopeFromQuery(query: string) { const match = query.match(/\bS(\d{1,2})(?:E(\d{1,3}))?\b/i); return { season: match ? Number(match[1]) : null, episode: match?.[2] ? Number(match[2]) : null }; }
function databaseBinding(): D1Database | null { return getRuntimeBindings().DB || null; }
function mediaBinding(): R2Bucket | null { return getRuntimeBindings().MEDIA || null; }
function safePath(value: string) { return value.replace(/[^a-z0-9._ -]+/gi, "_").slice(-180) || "media.bin"; }
function publicRequest(row: AcquisitionRow, progress: number | null) { return { id: row.id, state: row.state, progress, detail: row.detail || "Request is being processed.", title: row.title, scope: row.scope }; }
