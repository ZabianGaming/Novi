// Shared compatible (HLS) delivery: one FFmpeg encode window per playing source.
import { createReadStream } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { SEGMENT_SECONDS, segmentCount, segmentIndex, segmentName, transcodePlan, vodPlaylist } from "./playback-plan.mjs";
import { jsonResponse as json, readJsonBody } from "./media-router.mjs";
import { fileStat, remoteKey, safeNonNegativeInteger, safePositiveInteger, safeSource, waitForFile } from "./worker-helpers.mjs";

const PLAYBACK_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const ENCODER_PLAYLIST = ".encoder.m3u8";

export function createCompatibleHls({ playbackRoot, ffmpegCommand, probeFile, loadJob, protectsCache, maxTranscodes, preset, segmentWaitMs, idleMs }) {
  const sessions = new Map();
  const SEGMENT_WAIT_MS = segmentWaitMs, MAX_TRANSCODES = maxTranscodes, TRANSCODE_PRESET = preset, PLAYBACK_IDLE_MS = idleMs;
  let lastCacheCleanupAt = 0;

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
    const input = await readJsonBody(request);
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
    if (now - lastCacheCleanupAt >= 12 * 60 * 60_000) await cleanPlaybackCache();
  }

  async function cleanPlaybackCache() {
    const now = Date.now();
    lastCacheCleanupAt = now;
    const entries = await readdir(playbackRoot, { withFileTypes: true }).catch(() => []);
    await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
      if (sessions.has(entry.name) || protectsCache(entry.name)) return;
      const directory = join(playbackRoot, entry.name);
      const information = await fileStat(directory);
      if (information && now - information.mtimeMs > PLAYBACK_CACHE_TTL_MS && !protectsCache(entry.name)) await rm(directory, { recursive: true, force: true });
    }));
  }

  function terminateAll() { for (const session of sessions.values()) terminateChild(session.child); }

  return { sessions, streamLocalHls, createRemotePlayback, streamRemoteHls, stopPlayback, reapPlayback, cleanPlaybackCache, terminateAll };
}
