import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { spawn } from "node:child_process";
import { link, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { segmentIndex, segmentName, SEGMENT_SECONDS } from "../services/playback-plan.mjs";

const ASSET_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const RUNTIME_SECONDS = 30;
const TOKEN = "local-development";
const IDLE_MS = 1_500;

let root;
let configuredMovieRoot;
let worker;
let port;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "novi-playback-"));
  const assetDirectory = join(root, "movie", "1", ASSET_ID);
  await mkdir(assetDirectory, { recursive: true });
  await mkdir(join(root, ".novi-jobs"), { recursive: true });
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `testsrc2=size=640x360:rate=30:duration=${RUNTIME_SECONDS}`, "-f", "lavfi", "-i", `sine=frequency=440:duration=${RUNTIME_SECONDS}`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", join(assetDirectory, "test.mp4")]);
  configuredMovieRoot = await mkdtemp(join(tmpdir(), "novi-existing-movies-"));
  const existingDirectory = join(configuredMovieRoot, "Avengers - Endgame (2019)");
  await mkdir(existingDirectory, { recursive: true });
  await link(join(assetDirectory, "test.mp4"), join(existingDirectory, "Avengers Endgame (2019) - {IMAX} [DSNP][WEBDL-1080p][EAC3 Atmos 5.1][h264]-MZABI.mkv"));
  await writeFile(join(root, ".novi-jobs", `${ASSET_ID}.json`), JSON.stringify({ id: ASSET_ID, state: "stored", mediaType: "movie", tvdbId: 1, fileName: "test.mp4", probe: { duration: RUNTIME_SECONDS, streams: [{ codecName: "hevc", codecType: "video" }, { codecName: "ac3", codecType: "audio" }] } }));
  port = 3200 + Math.floor(Math.random() * 300);
  worker = spawn(process.execPath, ["services/media-worker.mjs"], { env: { ...process.env, NOVI_LIBRARY_ROOT: root, NOVI_MEDIA_WORKER_PORT: String(port), NOVI_MEDIA_WORKER_TOKEN: TOKEN, NOVI_PLAYBACK_IDLE_MS: String(IDLE_MS), NOVI_PLAYBACK_REAP_MS: "300", NOVI_TRANSCODE_PRESET: "ultrafast" }, stdio: "ignore" });
  await waitFor(async () => (await call("/health")).ok, 15_000, "media worker did not start");
});

after(async () => {
  if (worker && worker.exitCode === null) { const exited = new Promise((resolve) => worker.once("exit", resolve)); worker.kill("SIGTERM"); const forced = setTimeout(() => worker.kill("SIGKILL"), 5_000); await exited; clearTimeout(forced); }
  await rm(root, { recursive: true, force: true });
  await rm(configuredMovieRoot, { recursive: true, force: true });
});

beforeEach(async () => {
  await call(`/v1/playback/${ASSET_ID}`, { method: "DELETE" });
  await rm(join(root, ".novi-playback", ASSET_ID), { recursive: true, force: true });
});

test("the playlist covers the whole runtime before the encoder has produced it", async () => {
  const response = await call(`/v1/playback/${ASSET_ID}/hls/index.m3u8`);
  assert.equal(response.status, 200);
  const playlist = await response.text();
  const listed = [...playlist.matchAll(/^segment-\d{5}\.ts$/gm)].length;
  const onDisk = (await readdir(join(root, ".novi-playback", ASSET_ID)).catch(() => [])).filter((name) => name.endsWith(".ts")).length;

  assert.match(playlist, /#EXT-X-ENDLIST/, "playlist must be terminated so players do not treat it as live");
  assert.match(playlist, /#EXT-X-PLAYLIST-TYPE:VOD/);
  assert.equal(listed, Math.ceil(RUNTIME_SECONDS / SEGMENT_SECONDS));
  assert.ok(onDisk < listed, `expected an incomplete transcode, found ${onDisk} of ${listed} segments already written`);
});

test("the worker discovers, probes, and adopts a compatible pre-existing local movie", async () => {
  const response = await call("/v1/library/discover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tvdbId: 123, mediaType: "movie", title: "Avengers: Endgame", year: "2019", base: configuredMovieRoot }) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.matches.length, 1);
  assert.match(body.matches[0].relativePath, /Avengers Endgame \(2019\).*MZABI\.mkv$/);
  assert.equal(body.matches[0].probe.streams.some((stream) => stream.codecType === "video"), true);
  assert.equal(body.matches[0].probe.streams.some((stream) => stream.codecType === "audio"), true);
  assert.equal(body.matches[0].probe.streams.find((stream) => stream.codecType === "video").height, 360);
  assert.ok(body.matches[0].size > 0);
  const streamed = await call(`/v1/assets/${body.matches[0].id}`, { headers: { range: "bytes=0-31" } });
  assert.equal(streamed.status, 206);
  assert.equal((await streamed.arrayBuffer()).byteLength, 32);
  assert.equal((await health()).roots.movie, configuredMovieRoot);
});

test("stopping playback kills the encoder instead of leaving it running", async () => {
  await call(`/v1/playback/${ASSET_ID}/hls/index.m3u8`);
  await waitFor(async () => (await health()).transcodes.some((entry) => entry.key === ASSET_ID), 10_000, "encoder never started");

  const stopped = await call(`/v1/playback/${ASSET_ID}`, { method: "DELETE" });

  assert.equal(stopped.status, 204);
  await waitFor(async () => !(await health()).transcodes.length, 10_000, "encoder kept running after the client stopped");
});

test("an idle encoder is reaped even for a local library asset", async () => {
  await call(`/v1/playback/${ASSET_ID}/hls/index.m3u8`);
  await waitFor(async () => (await health()).transcodes.some((entry) => entry.key === ASSET_ID), 10_000, "encoder never started");

  await waitFor(async () => !(await health()).transcodes.length, IDLE_MS + 10_000, "idle local encoder was never reaped");
});

test("the advertised segment times match the ones the encoder actually writes", async () => {
  await call(`/v1/playback/${ASSET_ID}/hls/index.m3u8`);
  const advertised = [...(await (await call(`/v1/playback/${ASSET_ID}/hls/index.m3u8`)).text()).matchAll(/#EXTINF:([\d.]+),/g)].map((match) => Number(match[1]));
  await waitFor(async () => (await encoderDurations()).length >= 4, 60_000, "the encoder never produced enough segments to compare");

  const produced = await encoderDurations();

  assert.ok(produced.length >= 4);
  for (const { index, duration } of produced.slice(0, -1)) assert.equal(duration, advertised[index], `segment ${index} runs ${duration}s but the playlist promises ${advertised[index]}s`);
});

test("re-reading the playlist does not throw away work already encoded", async () => {
  await call(`/v1/playback/${ASSET_ID}/hls/index.m3u8`);
  await waitFor(async () => (await encoderDurations()).length >= 3, 30_000, "the encoder never got going");
  const before = (await encoderDurations()).length;

  await call(`/v1/playback/${ASSET_ID}/hls/index.m3u8`);

  assert.ok((await encoderDurations()).length >= before, "a repeat playlist request restarted the encoder from the beginning");
});

test("a playlist request clears segments left by an earlier encoder layout", async () => {
  const directory = join(root, ".novi-playback", ASSET_ID);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, "index.m3u8"), "#EXTM3U\n#EXT-X-PLAYLIST-TYPE:EVENT\n#EXTINF:8.333333,\nsegment-00000.ts\n");
  await writeFile(join(directory, segmentName(0)), "stale");

  await call(`/v1/playback/${ASSET_ID}/hls/index.m3u8`);

  await waitFor(async () => (await readdir(directory)).every((name) => name !== "index.m3u8"), 20_000, "the legacy playlist survived");
  await waitFor(async () => (await readFile(join(directory, segmentName(0))).catch(() => Buffer.alloc(0))).length > 100, 30_000, "the stale segment was served instead of re-encoded");
});

test("seeking past the encoder restarts it at the requested segment", async () => {
  await call(`/v1/playback/${ASSET_ID}/hls/index.m3u8`);
  const target = Math.ceil(RUNTIME_SECONDS / SEGMENT_SECONDS) - 2;

  const response = await call(`/v1/playback/${ASSET_ID}/hls/${segmentName(target)}`);

  assert.equal(response.status, 200);
  assert.ok(Number(response.headers.get("content-length")) > 0);
  assert.equal(segmentIndex(segmentName(target)), target);
});

/** Segment index to the runtime ffmpeg actually gave it, from the encoder's own playlist. */
async function encoderDurations() {
  const playlist = await readFile(join(root, ".novi-playback", ASSET_ID, ".encoder.m3u8"), "utf8").catch(() => "");
  return [...playlist.matchAll(/#EXTINF:([\d.]+),\n(segment-\d{5}\.ts)/g)].map((match) => ({ index: segmentIndex(match[2]), duration: Number(match[1]) }));
}
function health() { return call("/health").then((response) => response.json()); }
function call(path, init = {}) { return fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { authorization: `Bearer ${TOKEN}`, ...init.headers } }); }
function run(command, args) { return new Promise((resolve, reject) => { const child = spawn(command, args, { stdio: "ignore" }); child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`${command} exited ${code}`))); child.once("error", reject); }); }
async function waitFor(condition, timeout, message) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try { if (await condition()) return; } catch { /* the worker may still be starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(message);
}
