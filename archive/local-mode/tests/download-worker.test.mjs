import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import test from "node:test";
import { DownloadManager, safeFileName } from "../services/download-manager.mjs";

test("download filenames remove paths and control characters", () => {
  assert.equal(safeFileName('../A: B\n"Movie"'), '.._A_ B__Movie_.mp4');
  assert.ok(!safeFileName("/a\\b").includes("/"));
});
test("cancelling during probing prevents conversion and persistence omits source URLs", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-download-cancel-")); let finishProbe; let spawned = false;
  try {
    const manager = new DownloadManager({ directory: root, probe: { probe: () => new Promise((resolve) => finishProbe = resolve) }, spawnProcess: () => { spawned = true; } });
    await manager.initialize(); const job = await manager.create({ owner: "alice", input: "https://example.invalid/private?secret=example", fileName: "Movie" });
    assert.equal(manager.get(job.id, "bob"), null);
    assert.equal(await manager.remove(job.id, "bob"), false);
    await manager.remove(job.id, "alice"); finishProbe({ streams: [] });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(spawned, false); assert.equal(manager.get(job.id, "alice").state, "cancelled");
    const { readFile } = await import("node:fs/promises");
    assert.doesNotMatch(await readFile(join(root, `${job.id}.json`), "utf8"), /example.invalid|secret=/);
    manager.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});
test("worker exports a complete H264/AAC MP4 with owner checks, range transfer and cancellation", { timeout: 60000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-download-test-")); let worker;
  const id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"; const token = "isolated-download-worker";
  try {
    const directory = join(root, "movie", "1", id); await mkdir(directory, { recursive: true });
    const input = join(directory, "fixture.mp4"); const output = join(root, "downloaded.mp4");
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", input]);
    await mkdir(join(root, ".novi-jobs"));
    await writeFile(join(root, ".novi-jobs", `${id}.json`), JSON.stringify({ id, state: "stored", tvdbId: 1, fileName: "fixture.mp4", mediaType: "movie" }));
    const portServer = createServer(); portServer.listen(0, "127.0.0.1"); await once(portServer, "listening"); const port = portServer.address().port; await new Promise((resolve) => portServer.close(resolve));
    worker = spawn(process.execPath, ["services/media-worker.mjs"], { env: { ...process.env, NOVI_LIBRARY_ROOT: root, NOVI_MEDIA_WORKER_PORT: String(port), NOVI_MEDIA_WORKER_TOKEN: token, NOVI_LAN_DISCOVERY_ENABLED: "0", NOVI_APP_URL: "http://127.0.0.1:1" }, stdio: "ignore", windowsHide: true });
    const call = (path, init = {}) => fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "x-novi-request-id": "isolated-download-test", "content-type": "application/json", ...init.headers } });
    await waitFor(async () => (await call("/v1/downloads?owner=alice")).ok);
    assert.equal((await fetch(`http://127.0.0.1:${port}/v1/downloads?owner=alice`)).status, 401);
    const opened = await call("/internal/v2/sources/open", { method: "POST", body: JSON.stringify({ provider: "local", providerKey: id, sourceId: "fixture-source", sessionId: "fixture-download", supportsRange: true }) });
    const handle = await opened.json(); assert.equal(opened.status, 201, JSON.stringify(handle));
    const response = await call("/v1/downloads?owner=alice", { method: "POST", body: JSON.stringify({ handleId: handle.handleId, fileName: "Test movie" }) });
    assert.equal(response.status, 201); const job = await response.json(); assert.equal(job.owner, undefined);
    const path = `/v1/downloads/${job.id}`;
    assert.equal((await call(`${path}?owner=bob`)).status, 404);
    assert.equal((await call(`${path}/file?owner=alice`)).status, 409);
    const secondId = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff";
    const secondDirectory = join(root, "movie", "2", secondId); await mkdir(secondDirectory, { recursive: true });
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "1", "-c:v", "libx265", "-pix_fmt", "yuv420p", "-c:a", "aac", join(secondDirectory, "fixture.mp4")]);
    await writeFile(join(root, ".novi-jobs", `${secondId}.json`), JSON.stringify({ id: secondId, state: "stored", tvdbId: 2, fileName: "fixture.mp4", mediaType: "movie" }));
    const secondHandle = await (await call("/internal/v2/sources/open", { method: "POST", body: JSON.stringify({ provider: "local", providerKey: secondId, sourceId: "fixture-source-2", sessionId: "fixture-download-2", supportsRange: true }) })).json();
    const secondJob = await (await call("/v1/downloads?owner=alice", { method: "POST", body: JSON.stringify({ handleId: secondHandle.handleId, fileName: "HEVC fixture" }) })).json();
    await waitFor(async () => (await (await call(`/v1/downloads/${secondJob.id}?owner=alice`)).json()).state === "ready");
    const converted = await call(`/v1/downloads/${secondJob.id}/file?owner=alice`); await writeFile(output, Buffer.from(await converted.arrayBuffer()));
    const convertedProbe = JSON.parse(await run("ffprobe", ["-v", "error", "-show_streams", "-of", "json", output]));
    const convertedVideo = convertedProbe.streams.find((stream) => stream.codec_type === "video");
    assert.equal(convertedVideo.codec_name, "h264"); assert.ok(convertedVideo.width <= 320); assert.ok(convertedVideo.level <= 41);
    await waitFor(async () => { const current = await (await call(`${path}?owner=alice`)).json(); if (current.state === "failed") throw new Error(current.detail); return current.state === "ready"; });
    const file = await call(`${path}/file?owner=alice`); assert.equal(file.status, 200); assert.equal(file.headers.get("content-type"), "video/mp4");
    const bytes = Buffer.from(await file.arrayBuffer()); assert.ok(bytes.length > 1000); assert.equal(Number(file.headers.get("content-length")), bytes.length);
    await writeFile(output, bytes);
    const probe = JSON.parse(await run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", output]));
    assert.ok(probe.streams.some((stream) => stream.codec_name === "h264")); assert.ok(probe.streams.some((stream) => stream.codec_name === "aac")); assert.ok(Number(probe.format.duration) >= 1.9);
    const range = await call(`${path}/file?owner=alice`, { headers: { range: "bytes=0-99" } }); assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 100);
    assert.equal((await call(`${path}?owner=bob`, { method: "DELETE" })).status, 404);
    assert.equal((await call(`${path}?owner=alice`, { method: "DELETE" })).status, 204);
    assert.equal((await call(`${path}/file?owner=alice`)).status, 409);
  } finally { if (worker && worker.exitCode === null) { const exited = once(worker, "exit"); worker.kill("SIGTERM"); await exited; } await rm(root, { recursive: true, force: true }); }
});
function run(command, args) { return new Promise((resolve, reject) => { const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); let stdout = ""; let stderr = ""; child.stdout.on("data", (chunk) => stdout += chunk); child.stderr.on("data", (chunk) => stderr += chunk); child.once("error", reject); child.once("close", (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr))); }); }
async function waitFor(condition) { const deadline = Date.now() + 20000; while (Date.now() < deadline) { if (await condition().catch(() => false)) return; await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error("Download worker did not become ready."); }
