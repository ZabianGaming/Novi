import { createServer } from "node:http";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { promisify } from "node:util";
import { SEGMENT_SECONDS, segmentCount, segmentIndex, segmentName, transcodePlan, vodPlaylist } from "./playback-plan.mjs";
import { isPathWithinRoot, safeRelativePath } from "./library-path.mjs";
import { inspectBase, isSystemPath } from "./library-roots.mjs";
import { selectLocalMatches } from "./local-media-match.mjs";
import { promoteFile } from "./file-promotion.mjs";
import { LibraryIndex } from "./library-index.mjs";
import { selectSubtitleStream } from "./subtitle-stream.mjs";
import { authenticateWorkerRequest, readJsonBody } from "./media-router.mjs";
import { MediaProbe } from "./media-probe.mjs";
import { WorkerCapabilities } from "./worker-capabilities.mjs";
import { SourceManager } from "./source-manager.mjs";
import { TranscodeManager } from "./transcode-manager.mjs";
import { DownloadManager } from "./download-manager.mjs";
import { createExecutionPlan } from "./ffmpeg-planner.mjs";
import { MdnsAdvertiser } from "./mdns-advertiser.mjs";

const exec = promisify(execFile);
const ffmpegCommand = process.env.NOVI_FFMPEG_PATH?.trim() || "ffmpeg";
const ffprobeCommand = process.env.NOVI_FFPROBE_PATH?.trim() || "ffprobe";
const host = "127.0.0.1";
const port = Number(process.env.NOVI_MEDIA_WORKER_PORT || 3101);
const root = resolve(process.env.NOVI_LIBRARY_ROOT || ".novi/library");
const defaultStaging = join(root, ".staging");
let staging = defaultStaging;
const jobsRoot = join(root, ".novi-jobs");
const playbackRoot = join(root, ".novi-playback");
const rootsFile = join(jobsRoot, "library-roots.json");
const stagingFile = join(jobsRoot, "staging-path.json");
const token = process.env.NOVI_MEDIA_WORKER_TOKEN || (process.env.NODE_ENV === "production" ? "" : "local-development");
// Admin-defined roots are persisted independently from queue polling. Until a
// root is configured for a media type, the worker's own root is the answer.
const roots = { movie: "", series: "", audiobook: "" };
function rootFor(mediaType) { const base = roots[mediaType]; return base && !isSystemPath(base) ? base : root; }

const jobs = new Map();
const sessions = new Map();
const mediaProbe = new MediaProbe(ffprobeCommand);
const workerCapabilities = new WorkerCapabilities(ffmpegCommand, ffprobeCommand);
const sourceManager = new SourceManager({
  resolveLocal: async (providerKey) => (await loadJob(providerKey))?.target || null,
  validateRemote: (value) => safeSource(value),
});
const transcodeManager = new TranscodeManager({ maximumWeight: Math.max(1, Number(process.env.NOVI_TRANSCODE_WEIGHT || 4)), idleMs: Number(process.env.NOVI_PLAYBACK_IDLE_MS || 30_000), spawnProcess: (execution) => spawn(ffmpegCommand, execution.args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true }) });
const downloadManager = new DownloadManager({ directory: join(root, ".novi-downloads"), probe: mediaProbe, canStart: () => transcodeManager.activeWeight() < transcodeManager.maximumWeight, spawnProcess: (execution) => spawn(ffmpegCommand, execution.args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true }) });
await downloadManager.initialize();
const downloadCleanupTimer = setInterval(() => void downloadManager.cleanup().catch(() => {}), 60000); downloadCleanupTimer.unref();
const discoveryProbeCache = new Map();
const persistQueues = new Map();
let libraryIndex = null;
const PLAYBACK_IDLE_MS = Number(process.env.NOVI_PLAYBACK_IDLE_MS || 30_000);
const PLAYBACK_REAP_MS = Number(process.env.NOVI_PLAYBACK_REAP_MS || 15_000);
const PLAYBACK_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const SEGMENT_WAIT_MS = Number(process.env.NOVI_PLAYBACK_SEGMENT_WAIT_MS || 30_000);
const MAX_TRANSCODES = Math.max(1, Number(process.env.NOVI_MAX_TRANSCODES || 2));
const TRANSCODE_PRESET = /^(?:ultrafast|superfast|veryfast|faster|fast|medium)$/.test(process.env.NOVI_TRANSCODE_PRESET || "") ? process.env.NOVI_TRANSCODE_PRESET : "veryfast";
const ENCODER_PLAYLIST = ".encoder.m3u8";

if (!token) throw new Error("NOVI_MEDIA_WORKER_TOKEN is required in production.");
await Promise.all([mkdir(root, { recursive: true }), mkdir(jobsRoot, { recursive: true }), mkdir(playbackRoot, { recursive: true })]);
await restoreRoots();
await restoreStaging();
await mkdir(staging, { recursive: true });
libraryIndex = new LibraryIndex(join(jobsRoot, "library-index"));
await libraryIndex.configure(Object.values(roots).filter(Boolean));
await cleanPlaybackCache();
const playbackCleanupTimer = setInterval(() => void reapPlayback(), PLAYBACK_REAP_MS);
playbackCleanupTimer.unref();

const appUrl = (process.env.NOVI_APP_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const tickMs = Number(process.env.NOVI_ACQUISITION_TICK_MS || 15_000);
let ticking = false;
let acquisitionTickKey = null;
let nextAcquisitionTickAt = 0;

/**
 * Drive the web app's acquisition queue. The worker is the only long-running
 * process Novi is guaranteed to have, so it owns the heartbeat; all TorBox and
 * indexer knowledge stays on the web side where it already lives. Library
 * downloads therefore continue with no browser open anywhere.
 */
async function tick() {
  if (ticking || Date.now() < nextAcquisitionTickAt) return;
  ticking = true;
  try {
    acquisitionTickKey ||= `worker-${Date.now()}-${process.pid}`;
    const response = await fetch(`${appUrl}/api/v1/acquisition/tick`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-novi-idempotency-key": acquisitionTickKey }, signal: AbortSignal.timeout(Math.max(30_000, tickMs * 2)) });
    if (!response.ok) { process.stderr.write(`Novi acquisition tick failed: ${response.status}\n`); return; }
    const result = await response.json();
    nextAcquisitionTickAt = Date.now() + Math.max(tickMs, Math.min(60_000, Number(result.retryAfterSeconds || 0) * 1000));
    acquisitionTickKey = null;
  } catch { /* The web app may still be starting; the next tick retries. */ }
  finally { ticking = false; }
}

const acquisitionTimer = setInterval(() => void tick(), tickMs);
acquisitionTimer.unref();
void tick();

const taskTickMs = Math.max(5_000, Number(process.env.NOVI_TASK_TICK_MS || 5_000));
const workerId = `media-worker-${process.pid}`;
let taskTicking = false;
let nextTaskTickAt = 0;
async function tickTasks() {
  if (taskTicking || Date.now() < nextTaskTickAt) return;
  taskTicking = true;
  try {
    const response = await fetch(`${appUrl}/api/v1/internal/tasks/tick`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-novi-worker-id": workerId }, signal: AbortSignal.timeout(Math.max(30_000, taskTickMs * 4)) });
    if (!response.ok) { process.stderr.write(`Novi task tick failed: ${response.status}\n`); await response.body?.cancel(); return; }
    const result = await response.json();
    nextTaskTickAt = Date.now() + Math.max(taskTickMs, Math.min(30_000, Number(result.retryAfterSeconds || 0) * 1000));
  } catch { /* The application may still be starting; the next tick retries. */ }
  finally { taskTicking = false; }
}
const taskTimer = setInterval(() => void tickTasks(), taskTickMs);
taskTimer.unref();
void tickTasks();
const appOrigin = new URL(appUrl); let mdns = process.env.NOVI_LAN_DISCOVERY_ENABLED === "0"||process.env.NOVI_AUTH_DISABLED_FOR_TESTS==="1" ? null : new MdnsAdvertiser({ serverId: process.env.NOVI_SERVER_ID || "novi-local", serverName: process.env.NOVI_SERVER_NAME || "Novi", port: Number(appOrigin.port || (appOrigin.protocol === "https:" ? 443 : 80)), secure: appOrigin.protocol === "https:", revision: Number(process.env.NOVI_CONNECTION_REVISION || 1) }).start();
async function refreshDiscovery(){try{const response=await fetch(`${appUrl}/api/v1/internal/network/discovery`,{headers:{authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5_000)});if(!response.ok)return;const value=await response.json();if(!value.enabled){mdns?.close();mdns=null;return}if(!mdns)mdns=new MdnsAdvertiser(value).start();else mdns.update(value)}catch{/* Settings refresh retries without interrupting media service. */}}
const discoveryTimer=process.env.NOVI_AUTH_DISABLED_FOR_TESTS==="1"?null:setInterval(()=>void refreshDiscovery(),30_000);discoveryTimer?.unref();if(discoveryTimer)void refreshDiscovery();

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", `http://${host}:${port}`);
    if (!authenticateWorkerRequest(request, token)) return json(response, 401, { error: "unauthorized" });
    if (url.pathname.startsWith("/v1/downloads")) return handleDownload(request, response, url);
    if (request.method === "GET" && url.pathname === "/internal/v2/health/live") return json(response, 200, { live: true, checkedAt: new Date().toISOString() });
    if (request.method === "GET" && url.pathname === "/internal/v2/health/ready") { const capabilities = await workerCapabilities.inspect(); return json(response, capabilities.ready ? 200 : 503, { ready: capabilities.ready, checkedAt: capabilities.checkedAt }); }
    if (request.method === "GET" && url.pathname === "/internal/v2/capabilities") return json(response, 200, await workerCapabilities.inspect());
    if (request.method === "POST" && url.pathname === "/internal/v2/sources/open") return openV2Source(request, response);
    const renewSourceMatch = url.pathname.match(/^\/internal\/v2\/sources\/([A-Za-z0-9._:-]{1,128})\/renew$/);
    if (request.method === "POST" && renewSourceMatch) return renewV2Source(request, response, renewSourceMatch[1]);
    const sourceHandleMatch = url.pathname.match(/^\/internal\/v2\/sources\/([A-Za-z0-9._:-]{1,128})$/);
    if (request.method === "DELETE" && sourceHandleMatch) return releaseV2Source(response, sourceHandleMatch[1], url.searchParams.get("sessionId"));
    if (request.method === "POST" && url.pathname === "/internal/v2/probes") return probeV2Source(request, response);
    if (request.method === "POST" && url.pathname === "/internal/v2/transcodes") return subscribeV2Transcode(request, response);
    const transcodeStatusMatch = url.pathname.match(/^\/internal\/v2\/transcodes\/([a-f0-9]{32,128})$/i);
    if (request.method === "GET" && transcodeStatusMatch) { const job = transcodeManager.get(transcodeStatusMatch[1]); return job ? json(response, 200, job) : json(response, 404, { error: "transcode_not_found" }); }
    const transcodeReleaseMatch = url.pathname.match(/^\/internal\/v2\/transcodes\/([A-Za-z0-9._:-]{1,128})\/subscriptions\/([A-Za-z0-9._:-]{1,128})$/);
    if (request.method === "DELETE" && transcodeReleaseMatch) return releaseV2Transcode(response, transcodeReleaseMatch[1], transcodeReleaseMatch[2]);
    const transcodeArtifactMatch = url.pathname.match(/^\/internal\/v2\/transcodes\/([a-f0-9]{32,128})\/artifacts\/((?:[A-Za-z0-9._-]{1,64}\/)?[A-Za-z0-9._-]{1,128})$/i);
    if ((request.method === "GET" || request.method === "HEAD") && transcodeArtifactMatch) return streamV2TranscodeArtifact(request, response, transcodeArtifactMatch[1], transcodeArtifactMatch[2]);
    if (request.method === "GET" && url.pathname === "/health") return json(response, 200, await health());
    if (request.method === "POST" && url.pathname === "/v1/roots/validate") return json(response, 200, await inspectBase((await body(request)).base));
    if (request.method === "POST" && url.pathname === "/v1/roots/configure") return configureRoots(request, response);
    if (request.method === "POST" && url.pathname === "/v1/staging/configure") return configureStaging(request, response);
    if (request.method === "POST" && url.pathname === "/v1/assets/verify") return verifyAssets(request, response);
    if (request.method === "POST" && url.pathname === "/v1/library/discover") return discoverLocalAssets(request, response);
    if (request.method === "POST" && url.pathname === "/v1/import/jobs") return createImport(request, response);
    const jobMatch = url.pathname.match(/^\/v1\/import\/jobs\/([a-f0-9-]{36})$/i);
    if (request.method === "GET" && jobMatch) return json(response, 200, await loadJob(jobMatch[1]) || { id: jobMatch[1], state: "missing" });
    const assetMatch = url.pathname.match(/^\/v1\/assets\/([a-f0-9-]{36})$/i);
    if ((request.method === "GET" || request.method === "HEAD") && assetMatch) return streamAsset(request, response, assetMatch[1]);
    if (request.method === "DELETE" && assetMatch) return deleteAsset(response, assetMatch[1]);
    const localSubtitleMatch = url.pathname.match(/^\/v1\/assets\/([a-f0-9-]{36})\/subtitles\/english$/i);
    if (request.method === "GET" && localSubtitleMatch) return streamLocalSubtitle(response, localSubtitleMatch[1]);
    if (request.method === "POST" && url.pathname === "/v1/remote-subtitles/english") return streamRemoteSubtitle(request, response);
    const playbackMatch = url.pathname.match(/^\/v1\/playback\/([a-f0-9-]{36})\/hls\/(index\.m3u8|segment-\d{5}\.ts)$/i);
    if (request.method === "GET" && playbackMatch) return streamLocalHls(response, playbackMatch[1], playbackMatch[2]);
    const stopLocalMatch = url.pathname.match(/^\/v1\/playback\/([a-f0-9-]{36})$/i);
    if (request.method === "DELETE" && stopLocalMatch) return stopPlayback(response, stopLocalMatch[1]);
    if (request.method === "POST" && url.pathname === "/v1/remote-playback/jobs") return createRemotePlayback(request, response);
    const remotePlaybackMatch = url.pathname.match(/^\/v1\/remote-playback\/(\d+)\/(\d+)\/hls\/(index\.m3u8|segment-\d{5}\.ts)$/i);
    if (request.method === "GET" && remotePlaybackMatch) return streamRemoteHls(response, remotePlaybackMatch[1], remotePlaybackMatch[2], remotePlaybackMatch[3]);
    const stopRemoteMatch = url.pathname.match(/^\/v1\/remote-playback\/(\d+)\/(\d+)$/i);
    if (request.method === "DELETE" && stopRemoteMatch) return stopPlayback(response, remoteKey(stopRemoteMatch[1], stopRemoteMatch[2]));
    return json(response, 404, { error: "not_found" });
  } catch (error) { return json(response, 500, { error: "media_worker_failure", detail: error instanceof Error ? error.message : "Unknown media worker failure." }); }
});

server.listen(port, host, () => process.stdout.write(`Novi media worker: http://${host}:${port} · library ${root}\n`));

async function openV2Source(request, response) {
  try { return json(response, 201, await sourceManager.open(await readJsonBody(request))); }
  catch (error) { return json(response, 400, { error: error?.code || "source_open_failed", detail: error instanceof Error ? error.message : "Source opening failed." }); }
}
async function renewV2Source(request, response, handleId) {
  try { return json(response, 200, sourceManager.renew(handleId, await readJsonBody(request))); }
  catch (error) { return json(response, 404, { error: error?.code || "source_renew_failed", detail: error instanceof Error ? error.message : "Source renewal failed." }); }
}
function releaseV2Source(response, handleId, sessionId) { if (!sessionId) return json(response, 400, { error: "session_required" }); sourceManager.release(handleId, sessionId); return json(response, 200, { released: true }); }
async function probeV2Source(request, response) {
  const input = await readJsonBody(request); const handle = sourceManager.privateHandle(input.handleId);
  if (!handle) return json(response, 404, { error: "handle_not_found" });
  try { return json(response, 200, await mediaProbe.probe(handle.input)); } catch (error) { return json(response, 422, { error: "probe_failed", detail: error instanceof Error ? error.message : "Probe failed." }); }
}
async function subscribeV2Transcode(request, response) {
  const input = await readJsonBody(request); const handle = sourceManager.privateHandle(input.handleId);
  if (!handle) return json(response, 404, { error: "handle_not_found" });
  try {
    const directory = join(playbackRoot, input.signature); await mkdir(directory, { recursive: true });
    const renditions = Array.isArray(input.plan?.renditions) ? input.plan.renditions : [];
    if (renditions.length > 1) await Promise.all(renditions.map((entry) => mkdir(join(directory, entry.id), { recursive: true })));
    const output = renditions.length > 1 ? join(directory, "%v", "index.m3u8") : join(directory, "index.m3u8");
    const execution = createExecutionPlan(input.plan, handle.input, output);
    if (transcodeManager.privateJob(input.signature)?.state === "completed") {
      const manifests = execution.renditions?.length > 1 ? execution.renditions.map((entry) => join(directory, entry.id, "index.m3u8")) : [output];
      const required = execution.args.includes("-hls_fmp4_init_filename") ? [...manifests, join(directory, "init.mp4")] : manifests;
      const artifacts = await Promise.all(required.map(fileStat));
      if (artifacts.some((info) => !info?.isFile() || !info.size)) transcodeManager.restartCompleted(input.signature, execution);
    }
    return json(response, 201, transcodeManager.subscribe(input.signature, input.sessionId, execution, Number(input.weight) || 1));
  }
  catch (error) { return json(response, error?.code === "transcode_capacity_full" ? 503 : 400, { error: error?.code || "invalid_transcode_plan", detail: error instanceof Error ? error.message : "Transcode planning failed." }); }
}
function releaseV2Transcode(response, signature, sessionId) { transcodeManager.release(signature, sessionId); return json(response, 200, { released: true }); }
async function streamV2TranscodeArtifact(request, response, signature, fileName) {
  const job = transcodeManager.privateJob(signature); if (!job) return json(response, 404, { error: "transcode_not_found" });
  const filePath = join(playbackRoot, signature, fileName); if (!isPathWithinRoot(filePath, join(playbackRoot, signature))) return json(response, 400, { error: "invalid_artifact" });
  const release = transcodeManager.holdRequest(signature); response.once("close", release); response.once("finish", release);
  if (fileName.endsWith("index.m3u8") && job.executionPlan.onDemand && job.state !== "failed") {
    // A growing EVENT playlist is treated as live by browsers. Publish the
    // whole movie timeline while FFmpeg continues producing fixed segments.
    const manifest = Buffer.from(vodPlaylist(job.executionPlan.durationSeconds, job.executionPlan.segmentSeconds));
    response.writeHead(200, { "content-type": "application/vnd.apple.mpegurl", "content-length": String(manifest.length), "cache-control": "private, no-cache", "x-content-type-options": "nosniff" });
    return response.end(request.method === "HEAD" ? undefined : manifest);
  }
  let info = await fileStat(filePath);
  const deadline = Date.now() + SEGMENT_WAIT_MS;
  // Native HLS does not reliably retry 425 responses for init/segment files.
  // Wait for every active job, including video copies with converted audio.
  while ((!info || info.size === 0) && ["starting", "running"].includes(job.state) && Date.now() < deadline && !response.destroyed) {
    await new Promise((resolveWait) => setTimeout(resolveWait, 100)); info = await fileStat(filePath);
  }
  if (response.destroyed) return;
  if (!info || info.size === 0) return json(response, job.state === "failed" ? 502 : job.state === "completed" ? 404 : 425, { error: job.state === "failed" ? "transcode_failed" : job.state === "completed" ? "artifact_not_found" : "transcode_preparing", detail: job.diagnostics.join("").slice(-500) || undefined });
  const type = fileName.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : fileName.endsWith(".mp4") ? "video/mp4" : fileName.endsWith(".m4s") ? "video/iso.segment" : "video/mp2t";
  if (fileName.endsWith(".m3u8")) {
    // FFmpeg publishes event playlists by atomically replacing this file. On
    // Windows, keeping a read stream open prevents that rename and freezes the
    // client on an old segment list. Buffer the tiny manifest and close its
    // handle before sending any bytes.
    let manifest = null;
    try {
      manifest = await readFile(filePath);
      const text = manifest.toString("utf8");
      if (!text.includes("#EXT-X-START:")) manifest = Buffer.from(text.replace(/^#EXTM3U\r?\n/, "#EXTM3U\n#EXT-X-START:TIME-OFFSET=0,PRECISE=YES\n"));
    }
    catch { return json(response, 425, { error: "transcode_preparing" }); }
    response.writeHead(200, { "content-type": type, "content-length": String(manifest?.length ?? info.size), "cache-control": "private, no-cache", "x-content-type-options": "nosniff" });
    return response.end(request.method === "HEAD" ? undefined : manifest);
  }
  response.writeHead(200, { "content-type": type, "content-length": String(info.size), "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
  if (request.method === "HEAD") return response.end(); createReadStream(filePath).pipe(response);
}

async function createImport(request, response) {
  const input = await body(request);
  const id = typeof input.id === "string" && /^[a-f0-9-]{36}$/i.test(input.id) ? input.id : null;
  const sourceUrl = safeSource(input.sourceUrl);
  const mediaType = input.mediaType === "series" ? "series" : input.mediaType === "movie" ? "movie" : input.mediaType === "audiobook" ? "audiobook" : null;
  const tvdbId = Number(input.tvdbId);
  const catalogId = typeof input.catalogId === "string" && /^[a-z0-9:_-]{2,80}$/i.test(input.catalogId) ? input.catalogId : null;
  const fileName = safeName(input.fileName);
  const relativePath = typeof input.relativePath === "string" ? input.relativePath : null;
  if (!id || !sourceUrl || !mediaType || (mediaType === "audiobook" ? !catalogId : !Number.isSafeInteger(tvdbId) || tvdbId < 1) || !fileName) return json(response, 400, { error: "invalid_import" });
  if (Object.hasOwn(input, "base")) {
    const configured = await applyRootConfiguration({ [mediaType]: input.base }, true);
    if (!configured.ok) return json(response, 422, { error: "invalid_library_base", detail: configured.detail });
  }
  const existing = await loadJob(id);
  if (existing?.state === "stored") return json(response, 200, publicJob(existing));
  if (!jobs.has(id)) {
    const target = relativePath ? safeRelativePath(relativePath, rootFor(mediaType)) : join(root, mediaType, String(catalogId || tvdbId), id, fileName);
    if (!target) return json(response, 400, { error: "invalid_library_path" });
    const partial = join(staging, `${id}.partial`);
    const resumesPromotion = existing?.state === "failed" && /^EXDEV:/.test(existing.detail || "") && existing.total && existing.bytes === existing.total;
    const job = { id, state: "importing", mediaType, tvdbId: Number.isSafeInteger(tvdbId) ? tvdbId : null, catalogId, fileName, relativePath, target, partial, bytes: resumesPromotion ? existing.bytes : 0, total: resumesPromotion ? existing.total : null, updatedAt: new Date().toISOString(), detail: resumesPromotion ? "Retrying the verified library promotion." : "Downloading into Novi staging storage." };
    jobs.set(id, job);
    await persist(job);
    void importMedia(job, sourceUrl).finally(() => jobs.delete(id));
  }
  return json(response, 202, publicJob(jobs.get(id) || await loadJob(id)));
}

async function importMedia(job, sourceUrl) {
  try {
    await mkdir(dirname(job.target), { recursive: true });
    let offset = await size(job.partial);
    const completePartial = job.total && offset === job.total;
    if (!completePartial) {
      const upstream = await fetch(sourceUrl, { redirect: "manual", headers: offset ? { range: `bytes=${offset}-`, "user-agent": "Novi-Media-Worker/0.1" } : { "user-agent": "Novi-Media-Worker/0.1" }, signal: AbortSignal.timeout(6 * 60 * 60 * 1000) });
      if (upstream.status >= 300 && upstream.status < 400) throw new Error("The provider returned an unexpected redirect.");
      if ((!offset && !upstream.ok) || (offset && upstream.status !== 206) || !upstream.body) throw new Error(`The provider could not supply the media file (${upstream.status}).`);
      const total = totalSize(upstream.headers, offset);
      job.bytes = offset; job.total = total; job.updatedAt = new Date().toISOString();
      let lastPersisted = Date.now();
      const progress = new Transform({ transform(chunk, _encoding, callback) { offset += chunk.length; job.bytes = offset; job.updatedAt = new Date().toISOString(); if (Date.now() - lastPersisted > 5_000) { lastPersisted = Date.now(); void persist(job); } callback(null, chunk); } });
      await pipeline(Readable.fromWeb(upstream.body), progress, createWriteStream(job.partial, { flags: job.bytes ? "a" : "w" }));
    }
    job.state = "probing"; job.detail = "Inspecting media streams with FFprobe."; await persist(job);
    const probe = await probeFile(job.partial);
    const video = probe.streams?.find((stream) => stream.codec_type === "video");
    const audio = probe.streams?.find((stream) => stream.codec_type === "audio");
    if (job.mediaType !== "audiobook" && !video) throw new Error("Verification failed: the file contains no video stream.");
    if (!audio) throw new Error("Verification failed: the file contains no audio stream.");
    const checksum = await sha256(job.partial);
    await promoteFile(job.partial, job.target);
    await writeFile(`${job.target}.novi.json`, JSON.stringify({ assetId: job.id, mediaType: job.mediaType, tvdbId: job.tvdbId, catalogId: job.catalogId, fileName: job.fileName, checksum, probe, importedAt: new Date().toISOString() }, null, 2));
    Object.assign(job, { state: "stored", bytes: await size(job.target), total: await size(job.target), checksum, probe: compactProbe(probe), detail: "Verified and stored in the Novi library.", updatedAt: new Date().toISOString() });
    await persist(job);
  } catch (error) { Object.assign(job, { state: "failed", detail: error instanceof Error ? error.message : "Media import failed.", updatedAt: new Date().toISOString() }); await persist(job); }
}

/** Report what is actually on disk right now. Novi trusts the filesystem, not its own records. */
async function verifyAssets(request, response) {
  const input = await body(request);
  const ids = Array.isArray(input.ids) ? input.ids.filter((id) => typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id)).slice(0, 200) : [];
  const results = await Promise.all(ids.map(async (id) => {
    const job = await loadJob(id);
    const information = job?.target ? await fileStat(job.target) : null;
    return { id, exists: Boolean(information), size: information ? information.size : null };
  }));
  return json(response, 200, { results });
}

/**
 * Adopt media that already exists under a configured library root. The worker
 * owns traversal and probing so the web process never receives an absolute path
 * or gains general filesystem authority.
 */
async function discoverLocalAssets(request, response) {
  const input = await body(request);
  const mediaTypeValue = input.mediaType === "movie" || input.mediaType === "series" ? input.mediaType : null;
  const title = typeof input.title === "string" ? input.title.trim().slice(0, 240) : "";
  const tvdbId = safePositiveInteger(input.tvdbId);
  const season = optionalNonNegativeInteger(input.season);
  const episode = optionalNonNegativeInteger(input.episode);
  const absoluteEpisode = optionalNonNegativeInteger(input.absoluteEpisode);
  const year = typeof input.year === "string" && /^(?:18|19|20)\d{2}$/.test(input.year) ? input.year : null;
  if (!mediaTypeValue || !title || tvdbId === null || season === false || episode === false || absoluteEpisode === false) return json(response, 400, { error: "invalid_discovery" });
  if (Object.hasOwn(input, "base")) {
    const configured = await applyRootConfiguration({ [mediaTypeValue]: input.base }, true);
    if (!configured.ok) return json(response, 422, { error: "invalid_library_base", detail: configured.detail });
  }
  const base = rootFor(mediaTypeValue);
  const files = await cachedLibraryFiles(base, input.cachedOnly === true);
  const candidates = selectLocalMatches(files, { mediaType: mediaTypeValue, title, year, season, episode, absoluteEpisode }, mediaTypeValue === "movie" || season !== null && episode !== null ? 1 : 500);
  const matches = (await mapLimit(candidates, 4, async (candidate) => {
    const target = safeRelativePath(candidate.relativePath, base);
    if (!target) return null;
    let probe = emptyProbe();
    let probed = false;
    try { probe = await cachedProbe(target, candidate); probed = true; } catch { /* Keep the local file visible even when ffprobe is unavailable. */ }
    const video = probe.streams?.find((stream) => stream.codecType === "video");
    const audio = probe.streams?.find((stream) => stream.codecType === "audio");
    if (probed && (!video || !audio)) return null;
    const id = discoveredAssetId(mediaTypeValue, candidate.relativePath);
    const job = { id, state: "stored", mediaType: mediaTypeValue, tvdbId, fileName: candidate.relativePath.split("/").at(-1), relativePath: candidate.relativePath, bytes: candidate.size, total: candidate.size, probe, detail: probed ? "Discovered and verified in the existing local library." : "Discovered in the existing local library; media stream details are pending.", updatedAt: new Date().toISOString() };
    jobs.set(id, { ...job, target, partial: join(staging, `${id}.partial`) });
    await persist(job);
    return { id, relativePath: candidate.relativePath, fileName: job.fileName, size: candidate.size, modifiedAt: new Date(candidate.modifiedMs).toISOString(), seasonNumber: candidate.seasonNumber, episodeNumber: candidate.episodeNumber, absoluteEpisode: candidate.absoluteEpisode, probe, contentType: mediaType(job.fileName) };
  })).filter(Boolean);
  return json(response, 200, { matches });
}

async function configureRoots(request, response) {
  const input = await body(request);
  const configured = await applyRootConfiguration(input?.roots, true);
  if (!configured.ok) return json(response, 422, { error: "invalid_library_base", detail: configured.detail });
  return json(response, 200, { roots: { ...roots } });
}

async function configureStaging(request, response) {
  const input = await body(request);
  const value = typeof input?.path === "string" ? input.path.trim() : null;
  if (value === null) return json(response, 422, { error: "invalid_staging_path", detail: "The staging path must be a string." });
  if (value) {
    const verdict = await inspectBase(value);
    if (!verdict.allowed) return json(response, 422, { error: "invalid_staging_path", detail: verdict.detail });
  }
  staging = value ? resolve(value) : defaultStaging;
  await mkdir(staging, { recursive: true });
  await writeFile(`${stagingFile}.tmp`, JSON.stringify({ path: value }));
  await rename(`${stagingFile}.tmp`, stagingFile);
  return json(response, 200, { path: value });
}

/**
 * Keep admin-defined roots independent from the acquisition heartbeat. The
 * worker persists only validated absolute paths (or an empty default marker),
 * so a restart can resolve existing relative asset records before any tick.
 */
async function applyRootConfiguration(input, validate) {
  if (!input || typeof input !== "object") return { ok: false, detail: "Library roots are required." };
  const next = { ...roots }; let changed = false;
  for (const mediaTypeValue of ["movie", "series", "audiobook"]) {
    if (!Object.hasOwn(input, mediaTypeValue)) continue;
    const value = typeof input[mediaTypeValue] === "string" ? input[mediaTypeValue].trim() : null;
    if (value === null) return { ok: false, detail: `${mediaTypeValue}: The library base must be a string.` };
    if (validate) {
      const verdict = await inspectBase(value);
      if (!verdict.allowed) return { ok: false, detail: `${mediaTypeValue}: ${verdict.detail}` };
    } else if (value && (!isAbsolute(value) || isSystemPath(value))) continue;
    if (next[mediaTypeValue] !== value) { next[mediaTypeValue] = value; changed = true; }
  }
  if (changed) {
    Object.assign(roots, next);
    await writeFile(`${rootsFile}.tmp`, JSON.stringify(roots));
    await rename(`${rootsFile}.tmp`, rootsFile);
    await libraryIndex?.configure(Object.values(roots).filter(Boolean));
  }
  return { ok: true };
}

async function restoreRoots() {
  try { await applyRootConfiguration(JSON.parse(await readFile(rootsFile, "utf8")), false); }
  catch { /* First start or unreadable legacy state uses the worker default. */ }
}

async function restoreStaging() {
  try {
    const value = JSON.parse(await readFile(stagingFile, "utf8"))?.path;
    if (typeof value === "string" && value && isAbsolute(value) && !isSystemPath(value)) staging = resolve(value);
  } catch { /* First start or unreadable legacy state uses the worker default. */ }
}

async function cachedLibraryFiles(base, cachedOnly = false) {
  return cachedOnly ? libraryIndex.cachedFiles(base) : libraryIndex.files(base);
}

async function cachedProbe(target, candidate) {
  const cacheKey = `${target}:${candidate.size}:${candidate.modifiedMs}`;
  if (discoveryProbeCache.has(cacheKey)) return discoveryProbeCache.get(cacheKey);
  const probe = compactProbe(await probeFile(target));
  discoveryProbeCache.set(cacheKey, probe);
  if (discoveryProbeCache.size > 1_000) discoveryProbeCache.delete(discoveryProbeCache.keys().next().value);
  return probe;
}

async function mapLimit(items, concurrency, operation) {
  const results = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => { while (next < items.length) { const index = next; next += 1; results[index] = await operation(items[index]); } }));
  return results;
}

function discoveredAssetId(mediaTypeValue, relativePath) {
  const hex = createHash("sha256").update(`novi-local-v1\0${mediaTypeValue}\0${relativePath.toLowerCase()}`).digest("hex").slice(0, 32).split("");
  hex[12] = "5"; hex[16] = "8";
  return `${hex.slice(0, 8).join("")}-${hex.slice(8, 12).join("")}-${hex.slice(12, 16).join("")}-${hex.slice(16, 20).join("")}-${hex.slice(20).join("")}`;
}

async function handleDownload(request, response, url) {
  const owner = url.searchParams.get("owner") || "";
  if (!owner || owner.length > 128) return json(response, 400, { error: "download_owner_required" });
  if (url.pathname === "/v1/downloads" && request.method === "GET") return json(response, 200, { items: downloadManager.list(owner) });
  if (url.pathname === "/v1/downloads" && request.method === "POST") {
    const input = await readJsonBody(request); const handle = sourceManager.privateHandle(input.handleId);
    if (!handle) return json(response, 404, { error: "source_unavailable" });
    try { return json(response, 201, await downloadManager.create({ owner, input: handle.input, fileName: input.fileName })); }
    catch (error) { return json(response, error.status || 400, { error: "download_unavailable", detail: "Download conversion capacity is full or the source is unavailable." }); }
  }
  const match = /^\/v1\/downloads\/([a-f0-9-]{36})(\/file)?$/i.exec(url.pathname);
  const job = match ? downloadManager.get(match[1], owner) : null;
  if (!job) return json(response, 404, { error: "download_not_found" });
  if (!match[2] && request.method === "GET") return json(response, 200, job);
  if (!match[2] && request.method === "DELETE") { await downloadManager.remove(job.id, owner); response.writeHead(204); return response.end(); }
  if (match[2] && ["GET", "HEAD"].includes(request.method)) {
    if (job.state !== "ready") return json(response, 409, { error: "download_not_ready" });
    const path = downloadManager.path(job.id); const info = await stat(path);
    const range = parseRange(request.headers.range, info.size);
    if (range === false) { response.writeHead(416, { "content-range": `bytes */${info.size}` }); return response.end(); }
    const start = range?.start || 0; const end = range?.end ?? info.size - 1;
    response.writeHead(range ? 206 : 200, { "content-type": "video/mp4", "content-length": String(end - start + 1), "cache-control": "private, no-store", "accept-ranges": "bytes", ...(range ? { "content-range": `bytes ${start}-${end}/${info.size}` } : {}) });
    if (request.method === "HEAD") return response.end();
    const stream = createReadStream(path, { start, end });
    response.once("close", () => stream.destroy()); stream.once("error", () => response.destroy()); stream.pipe(response); return;
  }
  return json(response, 405, { error: "method_not_allowed" });
}

async function streamAsset(request, response, id) {
  const job = await loadJob(id);
  if (!job || job.state !== "stored") return json(response, 404, { error: "asset_not_found" });
  const information = await stat(job.target);
  const range = parseRange(request.headers.range, information.size);
  if (range === false) { response.writeHead(416, { "content-range": `bytes */${information.size}` }); return response.end(); }
  const start = range?.start ?? 0; const end = range?.end ?? information.size - 1;
  response.writeHead(range ? 206 : 200, { "accept-ranges": "bytes", "cache-control": "private, no-store", "content-type": mediaType(job.fileName), "content-length": String(end - start + 1), ...(range ? { "content-range": `bytes ${start}-${end}/${information.size}` } : {}) });
  if (request.method === "HEAD") return response.end();
  createReadStream(job.target, { start, end }).pipe(response);
}

async function deleteAsset(response, id) {
  const job = await loadJob(id);
  if (job?.target) {
    await rm(job.target, { force: true });
    await rm(`${job.target}.novi.json`, { force: true });
    await pruneEmptyParents(dirname(job.target), rootFor(job.mediaType));
    await persist({ ...job, state: "deleted", detail: "Removed from the Novi library.", updatedAt: new Date().toISOString() });
  }
  await rm(job?.partial || join(staging, `${id}.partial`), { force: true });
  response.writeHead(204, { "cache-control": "no-store" });
  response.end();
}

async function streamLocalSubtitle(response, id) {
  const job = await loadJob(id);
  if (!job || job.state !== "stored" || !job.target) return json(response, 404, { error: "asset_not_found" });
  return subtitleResponse(response, await extractEnglishSubtitle(job.target));
}

async function streamRemoteSubtitle(request, response) {
  const input = await body(request);
  const torrentId = safePositiveInteger(input.torrentId);
  const fileId = safeNonNegativeInteger(input.fileId);
  const sourceUrl = safeSource(input.sourceUrl);
  if (!torrentId || fileId === null || !sourceUrl) return json(response, 400, { error: "invalid_remote_subtitle" });
  return subtitleResponse(response, await extractEnglishSubtitle(sourceUrl.toString()));
}

async function extractEnglishSubtitle(source) {
  const probe = await probeFile(source);
  const selected = selectSubtitleStream(probe.streams || [], { languages: ["eng", "en"], preferForced: false, preferHearingImpaired: false });
  if (!selected) return null;
  try { const { stdout } = await exec(ffmpegCommand, ["-nostdin", "-hide_banner", "-loglevel", "error", "-i", source, "-map", `0:${selected.index}`, "-c:s", "webvtt", "-f", "webvtt", "pipe:1"], { timeout: 60_000, maxBuffer: 10 * 1024 * 1024 }); if (/^WEBVTT/m.test(stdout) && stdout.trim().length > 6) return stdout; }
  catch { /* The selected embedded stream is unreadable or cannot be converted. */ }
  return null;
}

function subtitleResponse(response, value) {
  if (!value) return json(response, 404, { error: "embedded_english_subtitle_not_found" });
  response.writeHead(200, { "content-type": "text/vtt; charset=utf-8", "content-length": Buffer.byteLength(value), "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" });
  response.end(value);
}

/** Remove directories emptied by a delete, stopping before the library root. */
async function pruneEmptyParents(directory, base) {
  for (let current = resolve(directory), root = resolve(base); current !== root && isPathWithinRoot(current, root); current = dirname(current)) {
    try { if ((await readdir(current)).length) return; await rm(current, { recursive: false, force: true }); } catch { return; }
  }
}

/* Compatible (HLS) delivery ------------------------------------------------ */

async function streamLocalHls(response, id, fileName) {
  const job = await loadJob(id);
  if (!job || job.state !== "stored") return json(response, 404, { error: "asset_not_found" });
  const session = sessions.get(id) ?? { key: id, directory: join(playbackRoot, id), source: job.target, durationSeconds: null, child: null, startIndex: null, pending: 0, lastAccess: Date.now() };
  session.source = job.target;
  session.durationSeconds ??= Number(job.probe?.duration) || null;
  sessions.set(id, session);
  return playbackArtifact(response, session, fileName);
}

async function createRemotePlayback(request, response) {
  const input = await body(request);
  const torrentId = safePositiveInteger(input.torrentId);
  const fileId = safeNonNegativeInteger(input.fileId);
  const sourceUrl = safeSource(input.sourceUrl);
  if (torrentId === null || fileId === null || !sourceUrl) return json(response, 400, { error: "invalid_remote_playback" });
  const key = remoteKey(torrentId, fileId);
  const session = sessions.get(key) ?? { key, directory: join(playbackRoot, key), source: sourceUrl.toString(), durationSeconds: null, child: null, startIndex: null, pending: 0, lastAccess: Date.now() };
  session.source = sourceUrl.toString();
  session.lastAccess = Date.now();
  sessions.set(key, session);
  try { await resolveDuration(session); } catch (error) { return json(response, 502, { error: "remote_playback_unreadable", detail: error instanceof Error ? error.message : "The provider stream could not be inspected." }); }
  return json(response, 200, { state: "ready", detail: "Novi is delivering one shared compatible stream.", durationSeconds: session.durationSeconds });
}

async function streamRemoteHls(response, torrentId, fileId, fileName) {
  const key = remoteKey(torrentId, fileId);
  const session = sessions.get(key);
  if (!session) return json(response, 409, { error: "playback_not_prepared", detail: "Prepare the shared compatible stream before requesting artifacts." });
  return playbackArtifact(response, session, fileName);
}

/**
 * Serve one artifact of a compatible stream.
 *
 * The playlist declares the whole runtime and is terminated with
 * `#EXT-X-ENDLIST` before the encoder has produced it, so players treat
 * delivery as on-demand. A growing playlist would read as live, and a live
 * player follows the moving encoder edge rather than the position the viewer
 * actually left off at.
 */
async function playbackArtifact(response, session, fileName) {
  session.lastAccess = Date.now();
  session.pending += 1;
  try {
    await resolveDuration(session);
    if (fileName.endsWith(".m3u8")) {
      await ensurePlaylistEncoder(session);
      const playlist = vodPlaylist(session.durationSeconds);
      response.writeHead(200, { "content-type": "application/vnd.apple.mpegurl", "content-length": String(Buffer.byteLength(playlist)), "cache-control": "private, no-cache", "x-content-type-options": "nosniff" });
      return response.end(playlist);
    }
    const index = segmentIndex(fileName);
    if (index === null || index >= segmentCount(session.durationSeconds)) return json(response, 404, { error: "segment_out_of_range" });
    const target = join(session.directory, fileName);
    if (!await fileStat(target)) {
      await ensureEncoder(session, index);
      if (!await waitForFile(target, SEGMENT_WAIT_MS, () => { session.lastAccess = Date.now(); }, () => session.lastError)) {
        if (session.lastError) throw new Error(session.lastError);
        return json(response, 503, { error: "playback_preparing", detail: "The compatible stream is still starting." }, { "retry-after": "3" });
      }
    }
    const information = await stat(target);
    response.writeHead(200, { "content-type": "video/mp2t", "content-length": String(information.size), "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" });
    createReadStream(target).pipe(response);
  } catch (error) {
    return json(response, 502, { error: "playback_unavailable", detail: error instanceof Error ? error.message : "The compatible stream is unavailable." });
  } finally { session.pending -= 1; session.lastAccess = Date.now(); }
}

async function stopPlayback(response, key) {
  await stopSession(key);
  response.writeHead(204, { "cache-control": "no-store" });
  response.end();
}

async function resolveDuration(session) {
  if (session.durationSeconds) return session.durationSeconds;
  const probe = await probeFile(session.source);
  const duration = Number(probe.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("The media runtime could not be determined.");
  session.durationSeconds = duration;
  return duration;
}

/**
 * Prepare delivery for a playlist request without discarding work in progress:
 * players may re-read the playlist, and each read must not restart the encoder.
 */
async function ensurePlaylistEncoder(session) {
  await withSessionLock(session, async () => {
    if (session.child) return;
    await discardLegacyWindow(session);
    const resumeAt = await firstMissingSegment(session);
    if (resumeAt !== null) await startEncoder(session, resumeAt);
  });
}

/**
 * Earlier releases served ffmpeg's own growing `index.m3u8` and let it choose
 * segment boundaries, so those segments do not line up with the timeline this
 * worker now advertises. Discard them rather than serve a playlist that lies.
 */
async function discardLegacyWindow(session) {
  if (await fileStat(join(session.directory, "index.m3u8"))) await rm(session.directory, { recursive: true, force: true });
}

/** Start or move the encoder window so it covers the requested segment. */
async function ensureEncoder(session, index) {
  await withSessionLock(session, async () => {
    const plan = transcodePlan({ requested: index, running: Boolean(session.child), startIndex: session.startIndex, readyIndex: await windowProgress(session) });
    if (plan.action === "wait") return;
    await startEncoder(session, plan.startIndex);
  });
}

/**
 * Run an encode window. `-output_ts_offset` stamps each window onto the same
 * absolute timeline as the playlist, so windows produced by separate runs join
 * without a seam and already-encoded segments stay usable.
 */
async function startEncoder(session, startIndex) {
  await killEncoder(session);
  await admitTranscode(session);
  await mkdir(session.directory, { recursive: true });
  const offset = startIndex * SEGMENT_SECONDS;
  const child = spawn(ffmpegCommand, ["-hide_banner", "-loglevel", "warning", "-nostats", "-progress", "pipe:2", "-y", ...(offset ? ["-ss", String(offset)] : []), "-i", session.source,
    "-map", "0:v:0", "-map", "0:a:0?",
    "-c:v", "libx264", "-preset", TRANSCODE_PRESET, "-crf", "21", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "192k", "-ac", "2",
    // Uniform segments keep the synthetic playlist honest: every entry is
    // exactly SEGMENT_SECONDS long, so a declared position is the real one.
    "-force_key_frames", `expr:gte(t,n_forced*${SEGMENT_SECONDS})`,
    "-muxdelay", "0", "-output_ts_offset", String(offset),
    "-f", "hls", "-hls_time", String(SEGMENT_SECONDS), "-hls_list_size", "0", "-hls_playlist_type", "event",
    "-hls_flags", "independent_segments+temp_file", "-start_number", String(startIndex),
    "-hls_segment_filename", join(session.directory, "segment-%05d.ts"), join(session.directory, ENCODER_PLAYLIST)], { stdio: ["ignore", "ignore", "pipe"] });
  session.child = child;
  session.startIndex = startIndex;
  session.encoderStartedAt = Date.now();
  session.lastObservedProgress = null;
  session.lastError = null;
  session.stderr = "";
  child.stderr?.on("data", (chunk) => { session.stderr = `${session.stderr}${String(chunk)}`.slice(-16_384); });
  child.once("exit", (code, signal) => { if (session.child === child) { if (code && code !== 0) session.lastError = `FFmpeg exited with code ${code}${signal ? ` (${signal})` : ""}: ${session.stderr.trim().slice(-2_000)}`; session.child = null; session.startIndex = null; } });
  child.once("error", (error) => { if (session.child === child) { session.lastError = `FFmpeg could not start: ${error.message}`; session.child = null; session.startIndex = null; } });
}

async function admitTranscode(session) {
  let active = [...sessions.values()].filter((candidate) => candidate !== session && candidate.child);
  while (active.length >= MAX_TRANSCODES) {
    const idle = active.filter((candidate) => !candidate.pending && !candidate.lock).sort((left, right) => left.lastAccess - right.lastAccess)[0];
    if (!idle) throw new Error(`The transcode limit (${MAX_TRANSCODES}) is busy. Try again shortly.`);
    await stopSession(idle.key);
    active = [...sessions.values()].filter((candidate) => candidate !== session && candidate.child);
  }
}

async function withSessionLock(session, operation) {
  while (session.lock) await session.lock;
  let release;
  session.lock = new Promise((resolveLock) => { release = resolveLock; });
  try { return await operation(); }
  finally { session.lock = null; release(); }
}

function killEncoder(session) {
  const child = session.child;
  if (!child) return Promise.resolve();
  session.child = null;
  session.startIndex = null;
  return new Promise((resolveKill) => {
    let settled = false;
    let forced;
    const finish = () => { if (settled) return; settled = true; if (forced) clearTimeout(forced); resolveKill(); };
    child.once("exit", finish);
    child.once("error", finish);
    if (!terminateChild(child)) return finish();
    forced = setTimeout(() => { terminateChild(child, true); finish(); }, 2_000);
    forced.unref();
  });
}

/** Node maps these signals to native process termination on Windows. */
function terminateChild(child, force = false) {
  if (!child || child.exitCode !== null) return false;
  try { return child.kill(force ? "SIGKILL" : "SIGTERM"); } catch { return false; }
}

async function stopSession(key) {
  const session = sessions.get(key);
  if (!session) return;
  sessions.delete(key);
  await withSessionLock(session, () => killEncoder(session));
}

/** How far the running encode window has got, ignoring segments cached earlier. */
async function windowProgress(session) {
  if (session.startIndex === null) return null;
  const entries = await readdir(session.directory).catch(() => []);
  let highest = null;
  for (const entry of entries) { const index = segmentIndex(entry); if (index !== null && index >= session.startIndex && (highest === null || index > highest)) highest = index; }
  return highest;
}

/** The first segment of the runtime that has not been encoded yet. */
async function firstMissingSegment(session) {
  const entries = new Set(await readdir(session.directory).catch(() => []));
  const total = segmentCount(session.durationSeconds);
  for (let index = 0; index < total; index += 1) if (!entries.has(segmentName(index))) return index;
  return null;
}

async function reapPlayback() {
  const now = Date.now();
  for (const [key, session] of [...sessions]) {
    if (session.child && now - session.encoderStartedAt < Math.max(8_000, PLAYBACK_IDLE_MS)) continue;
    if (!session.pending && now - session.lastAccess > PLAYBACK_IDLE_MS) await stopSession(key);
  }
  await cleanPlaybackCache();
}

async function cleanPlaybackCache() {
  const now = Date.now();
  const entries = await readdir(playbackRoot, { withFileTypes: true }).catch(() => []);
  await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
    if (sessions.has(entry.name) || transcodeManager.protectsCache(entry.name)) return;
    const directory = join(playbackRoot, entry.name);
    const information = await fileStat(directory);
    if (information && now - information.mtimeMs > PLAYBACK_CACHE_TTL_MS && !transcodeManager.protectsCache(entry.name)) await rm(directory, { recursive: true, force: true });
  }));
}

/* ------------------------------------------------------------------------- */

async function health() {
  const [ffprobe, ffmpeg] = await Promise.all([commandVersion(ffprobeCommand), commandVersion(ffmpegCommand)]);
  return { state: ffprobe && ffmpeg ? "ready" : "degraded", root, roots: { ...roots }, staging, ffprobe, ffmpeg, libraryIndexes: libraryIndex.status(), transcodeLimit: MAX_TRANSCODES, transcodes: [...sessions.values()].map(({ key, startIndex, durationSeconds, child, pending, lastError, stderr }) => ({ key, active: Boolean(child), pending, startIndex, durationSeconds, lastError: lastError || null, diagnostic: stderr?.trim().slice(-2_000) || null })) };
}
async function commandVersion(command) { try { const { stdout } = await exec(command, ["-version"], { timeout: 5_000 }); return stdout.split("\n")[0]; } catch { return null; } }
async function probeFile(path) { const { stdout } = await exec(ffprobeCommand, ["-v", "error", "-show_streams", "-show_format", "-of", "json", path], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }); return JSON.parse(stdout); }
async function sha256(path) { const hash = createHash("sha256"); await pipeline(createReadStream(path), new Transform({ transform(chunk, _encoding, callback) { hash.update(chunk); callback(); } })); return hash.digest("hex"); }
async function persist(job) {
  const value = JSON.stringify(publicJob(job)); const target = join(jobsRoot, `${job.id}.json`);
  const previous = persistQueues.get(job.id) || Promise.resolve();
  const queued = previous.catch(() => {}).then(async () => { await writeFile(`${target}.tmp`, value); await rename(`${target}.tmp`, target); });
  persistQueues.set(job.id, queued);
  try { await queued; } finally { if (persistQueues.get(job.id) === queued) persistQueues.delete(job.id); }
}
async function loadJob(id) {
  if (jobs.has(id)) return jobs.get(id);
  try {
    const job = JSON.parse(await readFile(join(jobsRoot, `${id}.json`), "utf8"));
    // Jobs stored before admin-defined layouts have no relativePath, so the legacy
    // location stays authoritative for them and old assets keep resolving.
    const target = job.relativePath ? safeRelativePath(job.relativePath, rootFor(job.mediaType)) : join(root, job.mediaType, String(job.tvdbId), job.id, job.fileName);
    if (!target) return null;
    return { ...job, target, partial: join(staging, `${job.id}.partial`) };
  } catch { return null; }
}
function publicJob(job) { if (!job) return null; return Object.fromEntries(Object.entries(job).filter(([key]) => key !== "target" && key !== "partial")); }
function remoteKey(torrentId, fileId) { return `torbox-${torrentId}-${fileId}`; }
async function size(path) { try { return (await stat(path)).size; } catch { return 0; } }
async function fileStat(path) { try { return await stat(path); } catch { return null; } }
async function waitForFile(path, timeout, heartbeat, failure) { const started = Date.now(); while (Date.now() - started < timeout) { if (await fileStat(path)) return true; if (failure?.()) return false; heartbeat?.(); await new Promise((resolveWait) => setTimeout(resolveWait, 100)); } return false; }
async function body(request) { let text = ""; for await (const chunk of request) { text += chunk; if (text.length > 65_536) throw new Error("Request body is too large."); } return JSON.parse(text || "{}"); }
function safeSource(value) { try { const url = new URL(String(value)); if (url.protocol !== "https:" || url.username || url.password || privateHost(url.hostname)) return null; return url; } catch { return null; } }
function privateHost(hostname) { const host = hostname.toLowerCase(); return host === "localhost" || /^(0|10|127|169\.254|192\.168)\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host); }
function safeName(value) { const name = typeof value === "string" ? value.replace(/[^a-z0-9._ -]+/gi, "_").replace(/^\.+/, "").slice(-180) : ""; return name && /\.(mp4|m4v|mkv|webm|mov|m4b|m4a|mp3|aac|flac|ogg|opus)$/i.test(name) ? name : null; }
function safePositiveInteger(value) { const number = Number(value); return Number.isSafeInteger(number) && number > 0 ? number : null; }
function safeNonNegativeInteger(value) { const number = Number(value); return Number.isSafeInteger(number) && number >= 0 ? number : null; }
function optionalNonNegativeInteger(value) { if (value === null || value === undefined || value === "") return null; const number = Number(value); return Number.isSafeInteger(number) && number >= 0 ? number : false; }
function totalSize(headers, offset) { const match = headers.get("content-range")?.match(/\/([0-9]+)$/); if (match) return Number(match[1]); const length = Number(headers.get("content-length")); return Number.isFinite(length) ? offset + length : null; }
function parseRange(value, total) { if (!value) return null; const match = /^bytes=(\d+)-(\d*)$/.exec(value); if (!match) return false; const start = Number(match[1]); const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1; return Number.isSafeInteger(start) && start >= 0 && start < total && end >= start ? { start, end } : false; }
function mediaType(name) { const extension = extname(name).toLowerCase(); return extension === ".mp4" || extension === ".m4v" ? "video/mp4" : extension === ".webm" ? "video/webm" : extension === ".mov" ? "video/quicktime" : extension === ".avi" ? "video/x-msvideo" : extension === ".ts" || extension === ".m2ts" ? "video/mp2t" : extension === ".m4b" || extension === ".m4a" ? "audio/mp4" : extension === ".mp3" ? "audio/mpeg" : extension === ".aac" ? "audio/aac" : extension === ".flac" ? "audio/flac" : extension === ".ogg" || extension === ".opus" ? "audio/ogg" : "video/x-matroska"; }
function compactProbe(probe) { return { duration: Number(probe.format?.duration) || null, bitRate: numericProbe(probe.format?.bit_rate), format: probe.format?.format_name || null, streams: (probe.streams || []).map((stream) => ({ index: stream.index, codecName: stream.codec_name, codecType: stream.codec_type, profile: stream.profile || null, level: numericProbe(stream.level), bitRate: numericProbe(stream.bit_rate), sampleRate: numericProbe(stream.sample_rate), channels: numericProbe(stream.channels), channelLayout: stream.channel_layout || null, width: numericProbe(stream.width), height: numericProbe(stream.height), pixelFormat: stream.pix_fmt || null, frameRate: rationalProbe(stream.avg_frame_rate || stream.r_frame_rate), colorTransfer: stream.color_transfer || null, language: typeof stream.tags?.language === "string" ? stream.tags.language.toLowerCase() : null, title: typeof stream.tags?.title === "string" ? stream.tags.title : null, default: Boolean(stream.disposition?.default), forced: Boolean(stream.disposition?.forced), hearingImpaired: Boolean(stream.disposition?.hearing_impaired) })), chapters: (probe.chapters || []).map(({ id, start_time, end_time, tags }) => ({ id: Number(id) || 0, start: Number(start_time) || 0, end: Number(end_time) || 0, title: typeof tags?.title === "string" ? tags.title : null })) }; }
function numericProbe(value) { const number = Number(value); return Number.isFinite(number) ? number : null; }
function rationalProbe(value) { if (typeof value !== "string") return numericProbe(value); const [rawNumerator, rawDenominator] = value.split("/"); const numerator = Number(rawNumerator); const denominator = Number(rawDenominator || 1); return Number.isFinite(numerator) && Number.isFinite(denominator) && denominator ? numerator / denominator : null; }
function emptyProbe() { return { duration: null, format: null, streams: [], chapters: [] }; }
function json(response, status, value, extra = {}) { const payload = JSON.stringify(value); response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload), "cache-control": "no-store", ...extra }); response.end(payload); }

function shutdown() { clearInterval(downloadCleanupTimer); downloadManager.close(); clearInterval(playbackCleanupTimer); clearInterval(acquisitionTimer); clearInterval(taskTimer); if(discoveryTimer)clearInterval(discoveryTimer); mdns?.close(); libraryIndex.close(); sourceManager.closeAll(); transcodeManager.closeAll(); for (const session of sessions.values()) terminateChild(session.child); server.close(); server.closeAllConnections(); }
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
