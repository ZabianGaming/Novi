import { createServer } from "node:http";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import { promisify } from "node:util";

const exec = promisify(execFile);
const host = "127.0.0.1";
const port = Number(process.env.NOVI_MEDIA_WORKER_PORT || 3101);
const root = resolve(process.env.NOVI_LIBRARY_ROOT || ".novi/library");
const staging = join(root, ".staging");
const jobsRoot = join(root, ".novi-jobs");
const playbackRoot = join(root, ".novi-playback");
const token = process.env.NOVI_MEDIA_WORKER_TOKEN || (process.env.NODE_ENV === "production" ? "" : "local-development");
const jobs = new Map();
const transcodes = new Map();
const remoteTranscodes = new Map();
const remoteLastAccess = new Map();
const REMOTE_IDLE_MS = 2 * 60 * 1000;
const REMOTE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

if (!token) throw new Error("NOVI_MEDIA_WORKER_TOKEN is required in production.");
await Promise.all([mkdir(root, { recursive: true }), mkdir(staging, { recursive: true }), mkdir(jobsRoot, { recursive: true }), mkdir(playbackRoot, { recursive: true })]);
await cleanRemotePlaybackCache();
const remoteCleanupTimer = setInterval(() => void reapRemotePlayback(), 60_000);
remoteCleanupTimer.unref();

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", `http://${host}:${port}`);
    if (request.headers.authorization !== `Bearer ${token}`) return json(response, 401, { error: "unauthorized" });
    if (request.method === "GET" && url.pathname === "/health") return json(response, 200, await health());
    if (request.method === "POST" && url.pathname === "/v1/import/jobs") return createImport(request, response);
    const jobMatch = url.pathname.match(/^\/v1\/import\/jobs\/([a-f0-9-]{36})$/i);
    if (request.method === "GET" && jobMatch) return json(response, 200, await loadJob(jobMatch[1]) || { id: jobMatch[1], state: "missing" });
    const assetMatch = url.pathname.match(/^\/v1\/assets\/([a-f0-9-]{36})$/i);
    if ((request.method === "GET" || request.method === "HEAD") && assetMatch) return streamAsset(request, response, assetMatch[1]);
    const playbackMatch = url.pathname.match(/^\/v1\/playback\/([a-f0-9-]{36})\/hls\/(index\.m3u8|segment-\d{5}\.ts)$/i);
    if (request.method === "GET" && playbackMatch) return streamHls(response, playbackMatch[1], playbackMatch[2]);
    if (request.method === "POST" && url.pathname === "/v1/remote-playback/jobs") return createRemotePlayback(request, response);
    const remotePlaybackMatch = url.pathname.match(/^\/v1\/remote-playback\/(\d+)\/(\d+)\/hls\/(index\.m3u8|segment-\d{5}\.ts)$/i);
    if (request.method === "GET" && remotePlaybackMatch) return streamRemoteHls(response, remotePlaybackMatch[1], remotePlaybackMatch[2], remotePlaybackMatch[3]);
    return json(response, 404, { error: "not_found" });
  } catch (error) { return json(response, 500, { error: "media_worker_failure", detail: error instanceof Error ? error.message : "Unknown media worker failure." }); }
});

server.listen(port, host, () => process.stdout.write(`Novi media worker: http://${host}:${port} · library ${root}\n`));

async function createImport(request, response) {
  const input = await body(request);
  const id = typeof input.id === "string" && /^[a-f0-9-]{36}$/i.test(input.id) ? input.id : null;
  const sourceUrl = safeSource(input.sourceUrl);
  const mediaType = input.mediaType === "series" ? "series" : input.mediaType === "movie" ? "movie" : null;
  const tvdbId = Number(input.tvdbId);
  const fileName = safeName(input.fileName);
  if (!id || !sourceUrl || !mediaType || !Number.isSafeInteger(tvdbId) || tvdbId < 1 || !fileName) return json(response, 400, { error: "invalid_import" });
  const existing = await loadJob(id);
  if (existing?.state === "stored") return json(response, 200, publicJob(existing));
  if (!jobs.has(id)) {
    const target = join(root, mediaType, String(tvdbId), id, fileName);
    const partial = join(staging, `${id}.partial`);
    const job = { id, state: "importing", mediaType, tvdbId, fileName, target, partial, bytes: 0, total: null, updatedAt: new Date().toISOString(), detail: "Downloading into Novi staging storage." };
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
    const upstream = await fetch(sourceUrl, { redirect: "manual", headers: offset ? { range: `bytes=${offset}-`, "user-agent": "Novi-Media-Worker/0.1" } : { "user-agent": "Novi-Media-Worker/0.1" }, signal: AbortSignal.timeout(6 * 60 * 60 * 1000) });
    if (upstream.status >= 300 && upstream.status < 400) throw new Error("The provider returned an unexpected redirect.");
    if ((!offset && !upstream.ok) || (offset && upstream.status !== 206) || !upstream.body) throw new Error(`The provider could not supply the media file (${upstream.status}).`);
    const total = totalSize(upstream.headers, offset);
    job.bytes = offset; job.total = total; job.updatedAt = new Date().toISOString();
    let lastPersisted = Date.now();
    const progress = new Transform({ transform(chunk, _encoding, callback) { offset += chunk.length; job.bytes = offset; job.updatedAt = new Date().toISOString(); if (Date.now() - lastPersisted > 5_000) { lastPersisted = Date.now(); void persist(job); } callback(null, chunk); } });
    await pipeline(Readable.fromWeb(upstream.body), progress, createWriteStream(job.partial, { flags: job.bytes ? "a" : "w" }));
    job.state = "probing"; job.detail = "Inspecting media streams with FFprobe."; await persist(job);
    const probe = await probeFile(job.partial);
    const video = probe.streams?.find((stream) => stream.codec_type === "video");
    const audio = probe.streams?.find((stream) => stream.codec_type === "audio");
    if (!video) throw new Error("Verification failed: the file contains no video stream.");
    if (!audio) throw new Error("Verification failed: the file contains no audio stream.");
    const checksum = await sha256(job.partial);
    await rename(job.partial, job.target);
    await writeFile(`${job.target}.novi.json`, JSON.stringify({ assetId: job.id, mediaType: job.mediaType, tvdbId: job.tvdbId, fileName: job.fileName, checksum, probe, importedAt: new Date().toISOString() }, null, 2));
    Object.assign(job, { state: "stored", bytes: await size(job.target), total: await size(job.target), checksum, probe: compactProbe(probe), detail: "Verified and atomically promoted into the Novi library.", updatedAt: new Date().toISOString() });
    await persist(job);
  } catch (error) { Object.assign(job, { state: "failed", detail: error instanceof Error ? error.message : "Media import failed.", updatedAt: new Date().toISOString() }); await persist(job); }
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

async function streamHls(response, id, fileName) {
  const job = await loadJob(id);
  if (!job || job.state !== "stored") return json(response, 404, { error: "asset_not_found" });
  const directory = join(playbackRoot, id);
  if (fileName === "index.m3u8") {
    await ensureHls(job, directory);
    if (!await waitForFile(join(directory, fileName), 20_000)) return json(response, 503, { error: "playback_preparing", detail: "The compatible stream is still starting." });
  }
  const target = join(directory, fileName);
  const information = await fileStat(target);
  if (!information) return json(response, 404, { error: "segment_not_ready" });
  response.writeHead(200, { "content-type": fileName.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t", "content-length": String(information.size), "cache-control": fileName.endsWith(".m3u8") ? "private, no-cache" : "private, max-age=86400", "x-content-type-options": "nosniff" });
  createReadStream(target).pipe(response);
}

async function createRemotePlayback(request, response) {
  const input = await body(request);
  const torrentId = safePositiveInteger(input.torrentId);
  const fileId = safeNonNegativeInteger(input.fileId);
  const sourceUrl = safeSource(input.sourceUrl);
  if (torrentId === null || fileId === null || !sourceUrl) return json(response, 400, { error: "invalid_remote_playback" });
  const key = `${torrentId}-${fileId}`;
  remoteLastAccess.set(key, Date.now());
  const directory = join(playbackRoot, `torbox-${key}`);
  const playlist = join(directory, "index.m3u8");
  if (await fileStat(playlist)) {
    const complete = (await readFile(playlist, "utf8")).includes("#EXT-X-ENDLIST");
    if (complete || remoteTranscodes.has(key)) return json(response, 200, { state: "ready", detail: "The shared compatible stream is ready." });
    await rm(directory, { recursive: true, force: true });
  }
  if (!remoteTranscodes.has(key)) {
    await mkdir(directory, { recursive: true });
    const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "warning", "-y", "-i", sourceUrl.toString(), "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-f", "hls", "-hls_time", "6", "-hls_list_size", "0", "-hls_playlist_type", "event", "-hls_flags", "independent_segments+temp_file", "-hls_segment_filename", join(directory, "segment-%05d.ts"), playlist], { stdio: "ignore" });
    remoteTranscodes.set(key, child);
    child.once("exit", () => remoteTranscodes.delete(key));
  }
  return json(response, 202, { state: "preparing", detail: "Novi is preparing one shared compatible stream." });
}

async function streamRemoteHls(response, torrentId, fileId, fileName) {
  remoteLastAccess.set(`${torrentId}-${fileId}`, Date.now());
  const target = join(playbackRoot, `torbox-${torrentId}-${fileId}`, fileName);
  if (!await waitForFile(target, fileName === "index.m3u8" ? 20_000 : 8_000)) return json(response, 503, { error: "playback_preparing", detail: "The compatible stream is still starting." });
  const information = await stat(target);
  response.writeHead(200, { "content-type": fileName.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t", "content-length": String(information.size), "cache-control": fileName.endsWith(".m3u8") ? "private, no-cache" : "private, max-age=86400", "x-content-type-options": "nosniff" });
  createReadStream(target).pipe(response);
}

async function reapRemotePlayback() {
  const now = Date.now();
  for (const [key, child] of remoteTranscodes) if (now - (remoteLastAccess.get(key) ?? now) > REMOTE_IDLE_MS) child.kill("SIGTERM");
  await cleanRemotePlaybackCache();
}

async function cleanRemotePlaybackCache() {
  const now = Date.now();
  const entries = await readdir(playbackRoot, { withFileTypes: true });
  await Promise.all(entries.filter((entry) => entry.isDirectory() && /^torbox-\d+-\d+$/.test(entry.name)).map(async (entry) => {
    const key = entry.name.slice("torbox-".length);
    if (remoteTranscodes.has(key)) return;
    const directory = join(playbackRoot, entry.name);
    const information = await stat(directory);
    const lastUsed = Math.max(information.mtimeMs, remoteLastAccess.get(key) ?? 0);
    if (now - lastUsed > REMOTE_CACHE_TTL_MS) await rm(directory, { recursive: true, force: true });
  }));
}

async function ensureHls(job, directory) {
  if (await fileStat(join(directory, "index.m3u8")) || transcodes.has(job.id)) return;
  await mkdir(directory, { recursive: true });
  const video = job.probe?.streams?.find((stream) => stream.codecType === "video");
  const audio = job.probe?.streams?.find((stream) => stream.codecType === "audio");
  const codecs = video?.codecName === "h264" ? audio?.codecName === "aac" ? ["-c", "copy"] : ["-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ac", "2"] : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-c:a", "aac", "-b:a", "192k", "-ac", "2"];
  const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "warning", "-y", "-i", job.target, "-map", "0:v:0", "-map", "0:a:0", ...codecs, "-f", "hls", "-hls_time", "6", "-hls_list_size", "0", "-hls_playlist_type", "event", "-hls_flags", "independent_segments+temp_file", "-hls_segment_filename", join(directory, "segment-%05d.ts"), join(directory, "index.m3u8")], { stdio: "ignore" });
  transcodes.set(job.id, child);
  child.once("exit", () => transcodes.delete(job.id));
}

async function health() {
  const [ffprobe, ffmpeg] = await Promise.all([commandVersion("ffprobe"), commandVersion("ffmpeg")]);
  return { state: ffprobe ? "ready" : "degraded", root, ffprobe, ffmpeg };
}
async function commandVersion(command) { try { const { stdout } = await exec(command, ["-version"], { timeout: 5_000 }); return stdout.split("\n")[0]; } catch { return null; } }
async function probeFile(path) { const { stdout } = await exec("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", path], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }); return JSON.parse(stdout); }
async function sha256(path) { const hash = createHash("sha256"); await pipeline(createReadStream(path), new Transform({ transform(chunk, _encoding, callback) { hash.update(chunk); callback(); } })); return hash.digest("hex"); }
async function persist(job) { const value = JSON.stringify(publicJob(job)); const target = join(jobsRoot, `${job.id}.json`); await writeFile(`${target}.tmp`, value); await rename(`${target}.tmp`, target); }
async function loadJob(id) { if (jobs.has(id)) return jobs.get(id); try { const job = JSON.parse(await readFile(join(jobsRoot, `${id}.json`), "utf8")); return { ...job, target: join(root, job.mediaType, String(job.tvdbId), job.id, job.fileName), partial: join(staging, `${job.id}.partial`) }; } catch { return null; } }
function publicJob(job) { if (!job) return null; return Object.fromEntries(Object.entries(job).filter(([key]) => key !== "target" && key !== "partial")); }
async function size(path) { try { return (await stat(path)).size; } catch { return 0; } }
async function fileStat(path) { try { return await stat(path); } catch { return null; } }
async function waitForFile(path, timeout) { const started = Date.now(); while (Date.now() - started < timeout) { if (await fileStat(path)) return true; await new Promise((resolveWait) => setTimeout(resolveWait, 100)); } return false; }
async function body(request) { let text = ""; for await (const chunk of request) { text += chunk; if (text.length > 65_536) throw new Error("Request body is too large."); } return JSON.parse(text || "{}"); }
function safeSource(value) { try { const url = new URL(String(value)); if (url.protocol !== "https:" || url.username || url.password || privateHost(url.hostname)) return null; return url; } catch { return null; } }
function privateHost(hostname) { const host = hostname.toLowerCase(); return host === "localhost" || /^(0|10|127|169\.254|192\.168)\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host); }
function safeName(value) { const name = typeof value === "string" ? value.replace(/[^a-z0-9._ -]+/gi, "_").replace(/^\.+/, "").slice(-180) : ""; return name && /\.(mp4|m4v|mkv|webm|mov)$/i.test(name) ? name : null; }
function safePositiveInteger(value) { const number = Number(value); return Number.isSafeInteger(number) && number > 0 ? number : null; }
function safeNonNegativeInteger(value) { const number = Number(value); return Number.isSafeInteger(number) && number >= 0 ? number : null; }
function totalSize(headers, offset) { const match = headers.get("content-range")?.match(/\/([0-9]+)$/); if (match) return Number(match[1]); const length = Number(headers.get("content-length")); return Number.isFinite(length) ? offset + length : null; }
function parseRange(value, total) { if (!value) return null; const match = /^bytes=(\d+)-(\d*)$/.exec(value); if (!match) return false; const start = Number(match[1]); const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1; return Number.isSafeInteger(start) && start >= 0 && start < total && end >= start ? { start, end } : false; }
function mediaType(name) { const extension = extname(name).toLowerCase(); return extension === ".mp4" || extension === ".m4v" ? "video/mp4" : extension === ".webm" ? "video/webm" : extension === ".mov" ? "video/quicktime" : "video/x-matroska"; }
function compactProbe(probe) { return { duration: Number(probe.format?.duration) || null, format: probe.format?.format_name || null, streams: (probe.streams || []).map(({ index, codec_name, codec_type, profile, channels, channel_layout, width, height }) => ({ index, codecName: codec_name, codecType: codec_type, profile: profile || null, channels: channels || null, channelLayout: channel_layout || null, width: width || null, height: height || null })) }; }
function json(response, status, value) { const payload = JSON.stringify(value); response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(payload), "cache-control": "no-store" }); response.end(payload); }

function shutdown() { clearInterval(remoteCleanupTimer); for (const child of [...transcodes.values(), ...remoteTranscodes.values()]) child.kill("SIGTERM"); server.close(); }
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
