import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("v2 playback publishes a stable movie timeline before encoding completes, with real aligned segments", { timeout: 90_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-v2-playback-"));
  const assetId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
  const signature = "c".repeat(64);
  const token = "isolated-playback-test";
  let worker;
  try {
    const directory = join(root, "movie", "1", assetId);
    await mkdir(directory, { recursive: true });
    await mkdir(join(root, ".novi-jobs"), { recursive: true });
    // Complex moving detail at 1080p exercises the real H264 quality settings.
    await run(process.env.NOVI_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=25:duration=13", "-f", "lavfi", "-i", "sine=frequency=440:duration=13", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "30", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", join(directory, "test.mp4")]);
    await writeFile(join(root, ".novi-jobs", `${assetId}.json`), JSON.stringify({ id: assetId, state: "stored", mediaType: "movie", tvdbId: 1, fileName: "test.mp4" }));
    const reservation = createServer(); reservation.listen(0, "127.0.0.1"); await once(reservation, "listening");
    const port = reservation.address().port; await new Promise((resolve) => reservation.close(resolve));
    worker = spawn(process.execPath, ["services/media-worker.mjs"], { env: { ...process.env, NOVI_LIBRARY_ROOT: root, NOVI_MEDIA_WORKER_PORT: String(port), NOVI_MEDIA_WORKER_TOKEN: token, NOVI_LAN_DISCOVERY_ENABLED: "0", NOVI_PLAYBACK_SEGMENT_WAIT_MS: "30000", NOVI_APP_URL: "http://127.0.0.1:1" }, stdio: "ignore", windowsHide: true });
    const call = (path, init = {}) => fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "x-novi-request-id": "v2-playback-test", "content-type": "application/json", ...init.headers } });
    await waitFor(async () => (await call("/internal/v2/health/live")).ok, 15_000);
    const opened = await call("/internal/v2/sources/open", { method: "POST", body: JSON.stringify({ provider: "local", providerKey: assetId, sourceId: "source_test", sessionId: "session_test" }) });
    assert.equal(opened.status, 201); const { handleId } = await opened.json();
    const subscribed = await call("/internal/v2/transcodes", { method: "POST", body: JSON.stringify({ handleId, signature, sessionId: "session_test", weight: 1, plan: { method: "video-transcode", videoStream: 0, audioStream: 1, videoCodec: "libx264", audioCodec: "aac", preset: "veryfast", durationSeconds: 13, segmentSeconds: 6, renditions: [{ id: "1080p", width: 1920, height: 1080, bitRate: 8_000_000 }] } }) });
    assert.equal(subscribed.status, 201);
    const path = `/internal/v2/transcodes/${signature}/artifacts/`;
    const initial = await call(`${path}index.m3u8`); assert.equal(initial.status, 200);
    const manifest = await initial.text();
    assert.match(manifest, /#EXT-X-PLAYLIST-TYPE:VOD/);
    assert.match(manifest, /#EXT-X-ENDLIST/);
    assert.doesNotMatch(manifest, /PLAYLIST-TYPE:EVENT/);
    assert.equal([...manifest.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, match) => sum + Number(match[1]), 0), 13);
    const state = await (await call(`/internal/v2/transcodes/${signature}`)).json();
    assert.notEqual(state.state, "completed", "the timeline must be available before the entire encode finishes");
    for (const file of ["segment-00000.ts", "segment-00001.ts", "segment-00002.ts"]) {
      const response = await call(`${path}${file}`); assert.equal(response.status, 200);
      assert.ok((await response.arrayBuffer()).byteLength > 0);
    }
    assert.equal(await (await call(`${path}index.m3u8`)).text(), manifest, "time passing and encoding progress must not move the movie timeline");
    const head = await call(`${path}index.m3u8`, { method: "HEAD" });
    assert.equal(Number(head.headers.get("content-length")), Buffer.byteLength(manifest));
    await waitFor(async () => (await (await call(`/internal/v2/transcodes/${signature}`)).json()).state === "completed", 30_000);
    const internal = await readFile(join(root, ".novi-playback", signature, "index.m3u8"), "utf8");
    const times = [...internal.matchAll(/#EXTINF:([\d.]+)/g)].map((match) => Number(match[1]));
    assert.equal(times.length, 3);
    assert.ok(Math.abs(times[0] - 6) < .08 && Math.abs(times[1] - 6) < .08, `bad segment boundaries: ${times}`);
    const probe = await run(process.env.NOVI_FFPROBE_PATH || "ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,codec_name,pix_fmt", "-of", "json", join(root, ".novi-playback", signature, "segment-00000.ts")]);
    const stream = JSON.parse(probe).streams[0];
    assert.deepEqual({ codec: stream.codec_name, width: stream.width, height: stream.height, pixels: stream.pix_fmt }, { codec: "h264", width: 1920, height: 1080, pixels: "yuv420p" });
  } finally {
    if (worker && worker.exitCode === null) { const exited = once(worker, "exit"); worker.kill("SIGTERM"); const force = setTimeout(() => worker.kill("SIGKILL"), 5_000); await exited; clearTimeout(force); }
    await rm(root, { recursive: true, force: true });
  }
});

test("HEVC audio conversion serves decodable fMP4 init and segments on the first request", { timeout: 60_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-hevc-playback-"));
  const assetId = "aaaaaaaa-bbbb-cccc-dddd-ffffffffffff";
  const signature = "d".repeat(64);
  const token = "isolated-hevc-test";
  let worker;
  try {
    const directory = join(root, "movie", "1", assetId);
    await mkdir(directory, { recursive: true });
    await mkdir(join(root, ".novi-jobs"), { recursive: true });
    await run(process.env.NOVI_FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=25:duration=7", "-f", "lavfi", "-i", "sine=frequency=440:duration=7", "-c:v", "libx265", "-preset", "ultrafast", "-pix_fmt", "yuv420p10le", "-x265-params", "pools=2:frame-threads=2:keyint=50", "-c:a", "ac3", "-shortest", join(directory, "test.mkv")]);
    await writeFile(join(root, ".novi-jobs", `${assetId}.json`), JSON.stringify({ id: assetId, state: "stored", mediaType: "movie", tvdbId: 1, fileName: "test.mkv" }));
    const reservation = createServer(); reservation.listen(0, "127.0.0.1"); await once(reservation, "listening");
    const port = reservation.address().port; await new Promise((resolve) => reservation.close(resolve));
    worker = spawn(process.execPath, ["services/media-worker.mjs"], { env: { ...process.env, NOVI_LIBRARY_ROOT: root, NOVI_MEDIA_WORKER_PORT: String(port), NOVI_MEDIA_WORKER_TOKEN: token, NOVI_LAN_DISCOVERY_ENABLED: "0", NOVI_APP_URL: "http://127.0.0.1:1" }, stdio: "ignore", windowsHide: true });
    const call = (path, init = {}) => fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "x-novi-request-id": "hevc-playback-test", "content-type": "application/json", ...init.headers } });
    await waitFor(async () => (await call("/internal/v2/health/live")).ok, 15_000);
    const opened = await call("/internal/v2/sources/open", { method: "POST", body: JSON.stringify({ provider: "local", providerKey: assetId, sourceId: "source_test", sessionId: "session_test" }) });
    const { handleId } = await opened.json();
    const subscribed = await call("/internal/v2/transcodes", { method: "POST", body: JSON.stringify({ handleId, signature, sessionId: "session_test", weight: 1, plan: { method: "audio-transcode", sourceVideoCodec: "hevc", audioCodec: "aac", durationSeconds: 7 } }) });
    assert.equal(subscribed.status, 201);
    const path = `/internal/v2/transcodes/${signature}/artifacts/`;
    const initial = await call(`${path}index.m3u8`); assert.equal(initial.status, 200, "wait for the first manifest rather than returning 425 to Safari");
    const manifest = await initial.text();
    assert.match(manifest, /#EXT-X-VERSION:7/);
    assert.match(manifest, /#EXT-X-MAP:URI="init.mp4"/);
    assert.match(manifest, /#EXT-X-START:TIME-OFFSET=0,PRECISE=YES/);
    assert.doesNotMatch(manifest, /segment-\d+\.ts/);
    for (const [file, type] of [["init.mp4", "video/mp4"], ["segment-00000.m4s", "video/iso.segment"]]) {
      const response = await call(`${path}${file}`); assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), type);
      assert.ok((await response.arrayBuffer()).byteLength > 0);
    }
    await waitFor(async () => (await (await call(`/internal/v2/transcodes/${signature}`)).json()).state === "completed", 15_000);
    // The first playlist can grow between requests while FFmpeg is encoding.
    const head = await call(`${path}index.m3u8`, { method: "HEAD" });
    assert.equal(Number(head.headers.get("content-length")), Buffer.byteLength(await (await call(`${path}index.m3u8`)).text()));
    const output = join(root, ".novi-playback", signature, "index.m3u8");
    const probe = JSON.parse(await run(process.env.NOVI_FFPROBE_PATH || "ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,codec_tag_string,pix_fmt", "-of", "json", output]));
    assert.equal(probe.streams[0].codec_name, "hevc");
    assert.equal(probe.streams[0].codec_tag_string, "hvc1");
    assert.equal(probe.streams[0].pix_fmt, "yuv420p10le");
    assert.equal(probe.streams[1].codec_name, "aac");
    await run(process.env.NOVI_FFMPEG_PATH || "ffmpeg", ["-v", "error", "-i", output, "-frames:v", "1", "-f", "null", "-"]);
    // Simulate an evicted artifact while the completed in-memory job survives.
    // Both the playlist and fMP4 initialization segment must trigger regeneration.
    for (const missing of ["index.m3u8", "init.mp4"]) {
      await rm(join(root, ".novi-playback", signature, missing));
      const restarted = await call("/internal/v2/transcodes", { method: "POST", body: JSON.stringify({ handleId, signature, sessionId: "session_second", weight: 1, plan: { method: "audio-transcode", sourceVideoCodec: "hevc", audioCodec: "aac", durationSeconds: 7 } }) });
      assert.equal(restarted.status, 201);
      assert.equal((await restarted.json()).subscribers, 2, "existing viewers retain their shared subscription");
      const artifact = await call(`${path}${missing}`); assert.equal(artifact.status, 200);
      assert.ok((await artifact.arrayBuffer()).byteLength > 0);
      await waitFor(async () => (await (await call(`/internal/v2/transcodes/${signature}`)).json()).state === "completed", 15_000);
    }
  } finally {
    if (worker && worker.exitCode === null) { const exited = once(worker, "exit"); worker.kill("SIGTERM"); await exited; }
    await rm(root, { recursive: true, force: true });
  }
});

function run(command, args) { return new Promise((resolve, reject) => { let stdout = ""; let stderr = ""; const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); child.stdout.on("data", (chunk) => { stdout += chunk; }); child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-2000); }); child.once("error", reject); child.once("exit", (code) => code === 0 ? resolve(stdout) : reject(new Error(`${command} exited ${code}: ${stderr}`))); }); }
async function waitFor(condition, timeout) { const deadline = Date.now() + timeout; while (Date.now() < deadline) { try { if (await condition()) return; } catch { /* process may still be starting */ } await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error("Timed out waiting for the test worker."); }
