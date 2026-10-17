import { queueInsert, queueUpdate, queueRecords, withQueueLease, assertQueueLease, QueueLeaseError } from "../acquisition/cloud-queue.ts";
import { IndexerClient } from "../indexers/client";
import { resolveNativeSource } from "../indexers/native";
import { searchConfiguredIndexers } from "../indexers/search";
import { resolveIndexerConfigurations } from "../indexers/store";
import { getLibrarySettings } from "../library/settings";
import { renderLibraryPath } from "../library/layout";
import { LocalLibraryClient } from "../library/client";
import { ensureNoviSchema } from "../persistence";
import { getRuntimeBindings } from "../runtime";
import { TorBoxClient, type TorBoxDownload } from "../torbox/client";
import { listBookAssets } from "./store";
import { audiobookCandidateScore, audiobookDownloadMatchScore, isStalledAudiobookDownload, supportedAudioFiles } from "./matching";

export interface AudiobookRequest { bookId: string; title: string; author: string; authorAliases?: string[]; userId: string }
interface AcquisitionRow { id: string; book_id: string; title: string; author: string; query: string; state: string; torbox_job_id: string | null; release_title: string | null; detail: string | null }

export class AudiobookAcquisitionError extends Error { constructor(message: string, readonly status = 502, readonly code = "audiobook_acquisition_failed") { super(message); this.name = "AudiobookAcquisitionError"; } }

export async function requestAudiobook(input: AudiobookRequest) { return withQueueLease(() => requestAudiobookLeased(input)); }

async function requestAudiobookLeased(input: AudiobookRequest) {
  const database = binding(); await ensureNoviSchema(database);
  const available = (await listBookAssets(input.bookId)).filter((asset) => asset.state === "stored");
  if (available.length) return { state: "available", detail: "This audiobook is already in the Novi library.", listenHref: `/listen/${input.bookId}/${available[0].id}` };
  const live = (await queueRecords<AcquisitionRow>(database, "audiobook_acquisitions", { book_id: input.bookId }, { states: ["searching", "preparing", "importing"], newest: true, limit: 1 }))[0];
  if (live) return { id: live.id, state: live.state, detail: live.detail || "Novi is preparing this audiobook." };

  const query = `${input.title} ${input.author} audiobook`;
  const authorNames = uniqueNames([input.author, ...(input.authorAliases ?? [])]);
  const downloads = await new TorBoxClient().listDownloads();
  const match = findDownloadForAuthors(downloads, input.title, authorNames);
  let jobId: string | null = match ? String(match.id) : null; let releaseTitle = match?.name ?? null; let detail = match ? "Reusing the matching TorBox download." : "Searching configured providers.";
  if (!match) {
    const replacement = await submitBestCandidateForAuthors(input.title, authorNames);
    jobId = replacement.jobId; releaseTitle = replacement.releaseTitle; detail = replacement.detail;
  }
  const id = crypto.randomUUID(); const now = new Date().toISOString();
  await queueInsert(database, "audiobook_acquisitions", { id: id, book_id: input.bookId, title: input.title, author: input.author, query: query, state: "preparing", torbox_job_id: jobId, release_title: releaseTitle, detail: detail, created_by: input.userId, created_at: now, updated_at: now });
  return { id, state: "preparing", detail };
}

export async function audiobookStatus(bookId: string) {
  const database = binding(); await ensureNoviSchema(database); const assets = await listBookAssets(bookId);
  const row = (await queueRecords<AcquisitionRow & { updated_at: string }>(database, "audiobook_acquisitions", { book_id: bookId }, { newest: true, limit: 1 }))[0];
  const acquisition = row ? { id: row.id, state: row.state, detail: row.detail, updatedAt: row.updated_at } : null;
  return { assets, acquisition, state: assets.some((asset) => asset.state === "stored") ? "available" : acquisition?.state ?? "missing" };
}

export async function runAudiobookTick() { return withQueueLease(() => runAudiobookTickLeased()); }

async function runAudiobookTickLeased() {
  const database = getRuntimeBindings().DB; if (!database) return { advanced: 0 }; await ensureNoviSchema(database);
  const rows = { results: await queueRecords<AcquisitionRow>(database, "audiobook_acquisitions", {}, { states: ["preparing", "importing"], retryExdev: true, limit: 10 }) };
  if (!rows.results.length) return { advanced: 0 };
  const downloads = await new TorBoxClient().listDownloads(); let advanced = 0;
  for (const row of rows.results) {
    try { if (await progressOne(database, row, downloads)) advanced += 1; }
    catch (error) { if (error instanceof QueueLeaseError) throw error; await queueUpdate(database, "audiobook_acquisitions", row.id, { state: "failed", detail: error instanceof Error ? error.message : "Audiobook import failed.", updated_at: new Date().toISOString() }); }
  }
  return { advanced };
}

async function progressOne(database: D1Database, row: AcquisitionRow, downloads: TorBoxDownload[]) {
  await assertQueueLease();
  const submittedJob = row.torbox_job_id ? downloads.find((item) => String(item.id) === row.torbox_job_id) : null;
  if (submittedJob && isStalledAudiobookDownload(submittedJob)) {
    if (/previous release had no seeds/i.test(row.detail || "")) throw new AudiobookAcquisitionError("Multiple matching releases had no seeds. Request the audiobook again later to retry provider discovery.", 409, "audiobook_releases_stalled");
    const replacement = await submitBestCandidate(row.query, row.title, row.author, new Set([row.release_title || submittedJob.name]));
    await queueUpdate(database, "audiobook_acquisitions", row.id, { torbox_job_id: replacement.jobId, release_title: replacement.releaseTitle, state: "preparing", detail: `The previous release had no seeds. ${replacement.detail}`, updated_at: new Date().toISOString() });
    return true;
  }
  const submitted = submittedJob && audiobookDownloadMatchScore(submittedJob, row.title, row.author) >= 0 ? submittedJob : null;
  const download = submitted ?? findDownload(downloads, row.title, row.author);
  if (!download) { await update(database, row.id, "preparing", "Waiting for the submitted TorBox audiobook download."); return false; }
  if (!download.ready) { await update(database, row.id, "preparing", `TorBox is preparing ${download.name} · ${Math.round(download.progress * 100)}%.`); return false; }
  const files = supportedAudioFiles(download.files);
  if (!files.length) throw new AudiobookAcquisitionError("The selected release contains no supported audiobook files.", 415, "audiobook_files_missing");
  const existing = await database.prepare("SELECT id, file_name AS fileName, chapter_index AS chapterIndex, state FROM audiobook_assets WHERE acquisition_id = ? ORDER BY chapter_index").bind(row.id).all<{ id: string; fileName: string; chapterIndex: number; state: string }>();
  const active = existing.results.find((asset) => asset.state !== "stored");
  if (active) {
    const status = await new LocalLibraryClient().importStatus(active.id);
    if (status.state === "failed" && /^EXDEV:/.test(status.detail || "")) {
      const file = files[active.chapterIndex];
      if (!file) throw new AudiobookAcquisitionError("The audiobook release changed before its import could be retried.");
      const title = chapterTitle(file.name, active.chapterIndex, files.length);
      const { layout } = await getLibrarySettings();
      const relativePath = renderLibraryPath(layout, { mediaType: "audiobook", title: row.title, author: row.author, chapter: active.chapterIndex + 1, chapterTitle: files.length === 1 ? `${row.title} - ${row.author}` : title, sourceFileName: active.fileName });
      await assertQueueLease();
      await database.prepare("UPDATE audiobook_assets SET relative_path=?, state='importing', updated_at=? WHERE id=?").bind(relativePath, new Date().toISOString(), active.id).run();
      const source = await new TorBoxClient().getStreamSource(download.id, file.id);
      await assertQueueLease();
      const retry = await new LocalLibraryClient().import({ id: active.id, sourceUrl: source.url, mediaType: "audiobook", catalogId: row.book_id, fileName: active.fileName, relativePath, base: layout.audiobook.base });
      await update(database, row.id, "importing", retry.detail || "Retrying the audiobook library promotion.");
      return true;
    }
    if (status.state === "failed") throw new AudiobookAcquisitionError(status.detail || "An audiobook file failed verification.");
    await assertQueueLease();
    if (status.state === "stored") await database.prepare("UPDATE audiobook_assets SET state='stored', duration_seconds=?, chapters_json=?, updated_at=? WHERE id=?").bind(status.probe?.duration ?? null, JSON.stringify(status.probe?.chapters ?? []), new Date().toISOString(), active.id).run();
    else { await update(database, row.id, "importing", status.detail || `Importing chapter ${active.chapterIndex + 1} of ${files.length}.`); return true; }
  }
  const stored = await database.prepare("SELECT chapter_index AS chapterIndex FROM audiobook_assets WHERE acquisition_id = ? AND state='stored'").bind(row.id).all<{ chapterIndex: number }>();
  const done = new Set(stored.results.map((item) => item.chapterIndex)); const nextIndex = files.findIndex((_file, index) => !done.has(index));
  if (nextIndex < 0) { await update(database, row.id, "stored", `Stored ${files.length} audiobook file${files.length === 1 ? "" : "s"} in the Novi library.`); return true; }
  const file = files[nextIndex]; const assetId = crypto.randomUUID(); const title = chapterTitle(file.name, nextIndex, files.length); const outputName = normalizedFileName(file.name, row.title, title, nextIndex, files.length);
  const { layout } = await getLibrarySettings(); const relativePath = renderLibraryPath(layout, { mediaType: "audiobook", title: row.title, author: row.author, chapter: nextIndex + 1, chapterTitle: files.length === 1 ? `${row.title} - ${row.author}` : title, sourceFileName: outputName }); const now = new Date().toISOString();
  await assertQueueLease();
  await database.prepare("INSERT INTO audiobook_assets (id, book_id, acquisition_id, file_name, relative_path, chapter_index, chapter_title, chapters_json, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'importing', ?, ?)").bind(assetId, row.book_id, row.id, outputName, relativePath, nextIndex, title, now, now).run();
  const source = await new TorBoxClient().getStreamSource(download.id, file.id);
  await assertQueueLease();
  const job = await new LocalLibraryClient().import({ id: assetId, sourceUrl: source.url, mediaType: "audiobook", catalogId: row.book_id, fileName: outputName, relativePath, base: layout.audiobook.base });
  await assertQueueLease();
  if (job.state === "stored") await database.prepare("UPDATE audiobook_assets SET state='stored', duration_seconds=?, chapters_json=?, updated_at=? WHERE id=?").bind(job.probe?.duration ?? null, JSON.stringify(job.probe?.chapters ?? []), new Date().toISOString(), assetId).run();
  await update(database, row.id, "importing", files.length === 1 ? "Importing and verifying the audiobook." : `Importing chapter ${nextIndex + 1} of ${files.length} in order.`); return true;
}

async function resolveConfigured(providerId: string, sourceUrl: string) { const configuration = (await resolveIndexerConfigurations()).find((item) => item.id === providerId); if (!configuration) throw new AudiobookAcquisitionError("The selected provider is no longer configured."); return new IndexerClient().resolveTorrentSource(configuration, sourceUrl); }
function findDownload(downloads: TorBoxDownload[], title: string, author: string) { return downloads.map((download) => ({ download, score: audiobookDownloadMatchScore(download, title, author) })).filter((item) => item.score >= 0 && !isStalledAudiobookDownload(item.download)).sort((a, b) => b.score - a.score)[0]?.download; }
function findDownloadForAuthors(downloads: TorBoxDownload[], title: string, authors: string[]) { return authors.map((author) => findDownload(downloads, title, author)).find(Boolean); }
async function submitBestCandidateForAuthors(title: string, authors: string[]) {
  let lastError: unknown = null;
  for (const author of authors) {
    try { return await submitBestCandidate(`${title} ${author} audiobook`, title, author); }
    catch (error) { lastError = error; }
  }
  if (lastError instanceof Error) throw lastError;
  throw new AudiobookAcquisitionError("No usable audiobook release was returned by the configured providers.", 404, "audiobook_release_not_found");
}
async function submitBestCandidate(query: string, title: string, author: string, excludedTitles = new Set<string>()) {
  const response = await searchConfiguredIndexers(query, { mediaType: "audiobook" });
  const excluded = new Set([...excludedTitles].map(normalizeReleaseTitle));
  const candidates = response.results.filter((item) => item.protocol !== "newznab" && item.sourceUrl && audiobookCandidateScore(item, title, author) >= 0 && !excluded.has(normalizeReleaseTitle(item.title))).sort((a, b) => audiobookCandidateScore(b, title, author) - audiobookCandidateScore(a, title, author));
  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      const sourceUrl = candidate.sourceUrl!;
      const source = candidate.protocol === "native" ? await resolveNativeSource(candidate.providerId, sourceUrl) : await resolveConfigured(candidate.providerId, sourceUrl);
      await assertQueueLease(false);
      const submitted = source.magnet ? await new TorBoxClient().createTorrent(source.magnet, false) : await new TorBoxClient().createTorrentFile(source.file!, source.filename || "audiobook.torrent", false);
      return { jobId: submitted.jobId, releaseTitle: candidate.title, detail: submitted.detail };
    } catch (error) { lastError = error; }
  }
  if (lastError instanceof Error) throw lastError;
  throw new AudiobookAcquisitionError("No usable audiobook release was returned by the configured providers.", 404, "audiobook_release_not_found");
}
function normalizeReleaseTitle(value: string) { return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function uniqueNames(values: string[]) { const seen = new Set<string>(); return values.filter((value) => { const key = normalizeReleaseTitle(value); if (!key || seen.has(key)) return false; seen.add(key); return true; }); }
function chapterTitle(fileName: string, index: number, count: number) { if (count === 1) return "Full book"; const value = fileName.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, "").replace(/^\s*(?:cd|disc|part|chapter|track)?\s*\d+[ ._-]*/i, "").replace(/[._]+/g, " ").trim(); return value || `Chapter ${index + 1}`; }
function normalizedFileName(source: string, bookTitle: string, title: string, index: number, count: number) { const extension = source.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase() || ".m4b"; const stem = count === 1 ? `${bookTitle}` : `${String(index + 1).padStart(3, "0")} - ${title}`; return `${stem.replace(/[^a-z0-9 ._'()-]+/gi, "-").replace(/\s+/g, " ").trim()}${extension}`; }
async function update(database: D1Database, id: string, state: string, detail: string) { await queueUpdate(database, "audiobook_acquisitions", id, { state: state, detail: detail, updated_at: new Date().toISOString() }); }
function binding() { const database = getRuntimeBindings().DB; if (!database) throw new AudiobookAcquisitionError("Audiobook request storage is unavailable.", 503, "audiobook_storage_unavailable"); return database; }
