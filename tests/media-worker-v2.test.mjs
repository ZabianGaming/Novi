import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { join, resolve } from "node:path";
import { createExecutionPlan } from "../services/ffmpeg-planner.mjs";
import { masterPlaylist, renditionLadder } from "../services/hls-master.mjs";
import { LibraryEventCoalescer } from "../services/library-monitor.mjs";
import { needsProbe, reconciliationUpdates, sourceFingerprint } from "../services/library-refresh.mjs";
import { normalizeProbe } from "../services/media-probe.mjs";
import { SourceManager } from "../services/source-manager.mjs";
import { TranscodeAdmissionError, TranscodeManager } from "../services/transcode-manager.mjs";
import { trickplayVtt } from "../services/trickplay-worker.mjs";

test("completed cache regeneration preserves viewers and never restarts active encoders", () => {
  const children = [];
  const manager = new TranscodeManager({ spawnProcess: () => { const child = new EventEmitter(); children.push(child); return child; } });
  const signature = "e".repeat(64); const original = manager.subscribe(signature, "one", { args: ["original"] });
  manager.subscribe(signature, "two", { args: [] });
  assert.equal(manager.restartCompleted(signature, { args: ["replacement"] }), false);
  assert.equal(children.length, 1); assert.equal(manager.protectsCache(signature), true);
  children[0].emit("close", 0);
  assert.equal(manager.restartCompleted(signature, { args: ["replacement"] }), true);
  assert.equal(children.length, 2); assert.equal(manager.get(signature).id, original.id);
  assert.equal(manager.get(signature).subscribers, 2);
  manager.release(signature, "one"); manager.release(signature, "two");
  assert.equal(manager.protectsCache(signature), true, "encoder output cannot be evicted while still running");
  children[1].emit("close", 0);
  assert.equal(manager.protectsCache(signature), false);
  const release = manager.holdRequest(signature);
  assert.equal(manager.protectsCache(signature), true, "an in-flight segment protects completed cache");
  release(); assert.equal(manager.protectsCache(signature), false);
});

test("worker execution arguments come only from validated plan fields", () => {
  const execution = createExecutionPlan({ method: "audio-transcode", videoStream: 0, audioStream: 1, audioCodec: "aac", format: "hls", segmentSeconds: 6 }, "C:\\Media\\movie.mkv", "C:\\Cache\\index.m3u8");
  assert.deepEqual(execution.args.slice(0, 6), ["-hide_banner", "-nostdin", "-y", "-i", "C:\\Media\\movie.mkv", "-map"]);
  assert.ok(execution.args.includes("copy")); assert.ok(execution.args.includes("aac"));
  assert.equal(execution.args[execution.args.indexOf("-hls_playlist_type") + 1], "event", "the first segments must be playable before a movie finishes encoding");
  assert.throws(() => createExecutionPlan({ method: "video-transcode", videoCodec: "libx264; rm -rf /" }, "input", "output"), /Unsupported video codec/);
});

test("worker builds one bounded FFmpeg graph for an adaptive HLS ladder", () => {
  const output = "C:\\Cache\\%v\\index.m3u8";
  const execution = createExecutionPlan({ method: "video-transcode", videoStream: 2, audioStream: 4, videoCodec: "libx264", audioCodec: "aac", format: "hls", renditions: [{ id: "1080p", width: 1920, height: 1080, bitRate: 8_000_000 }, { id: "720p", width: 1280, height: 720, bitRate: 4_000_000 }] }, "C:\\Media\\movie.mkv", output);
  assert.ok(execution.args.includes("v:0,a:0,name:1080p v:1,a:1,name:720p"));
  assert.equal(execution.args[execution.args.indexOf("-hls_playlist_type") + 1], "event");
  assert.equal(execution.args.filter((value) => value === "0:2").length, 2);
  assert.throws(() => createExecutionPlan({ method: "video-transcode", format: "hls", renditions: [{ id: "../escape", width: 1920, height: 1080, bitRate: 1_000_000 }] }, "input", output), /Invalid rendition ID/);
});

test("a single HLS rendition scales once instead of transcoding the 4K source unchanged", () => {
  const execution = createExecutionPlan({ method: "video-transcode", videoStream: 0, audioStream: 1, videoCodec: "libx264", audioCodec: "aac", format: "hls", renditions: [{ id: "1080p", width: 1920, height: 1080, bitRate: 8_000_000 }] }, "C:\\Media\\movie.mkv", "C:\\Cache\\index.m3u8");
  assert.ok(execution.args.includes("scale=1920:1080:force_original_aspect_ratio=decrease"));
  assert.equal(execution.args[execution.args.indexOf("-maxrate") + 1], "8000000");
  assert.equal(execution.args[execution.args.indexOf("-crf") + 1], "21");
});

test("opened sources are shared and released only after their final viewer", async () => {
  const manager = new SourceManager({ resolveLocal: async () => "C:\\Media\\movie.mp4", validateRemote: () => null });
  const command = { provider: "local", providerKey: "asset-one", sourceId: "source_one", sessionId: "session_one" };
  const first = await manager.open(command); const second = await manager.open({ ...command, sessionId: "session_two" });
  assert.equal(first.handleId, second.handleId); assert.equal(manager.release(first.handleId, "session_one"), false); assert.equal(manager.release(first.handleId, "session_two"), true);
});

test("shared transcodes preserve active subscribers and enforce weighted admission", () => {
  const manager = new TranscodeManager({ maximumWeight: 2, idleMs: 0 }); const signature = "a".repeat(64);
  const first = manager.subscribe(signature, "viewer-one", { args: [] }, 2); const second = manager.subscribe(signature, "viewer-two", { args: [] }, 2);
  assert.equal(first.id, second.id); assert.equal(second.subscribers, 2);
  assert.throws(() => manager.subscribe("b".repeat(64), "viewer-three", { args: [] }, 1), TranscodeAdmissionError);
  manager.release(signature, "viewer-one"); assert.equal(manager.reap().length, 0); manager.release(signature, "viewer-two"); assert.equal(manager.reap().length, 1);
});

test("adaptive HLS never upscales and publishes accurate variants", () => {
  const ladder = renditionLadder({ width: 1920, height: 1080, bitRate: 10_000_000 });
  assert.deepEqual(ladder.map((item) => item.height), [1080, 720, 480]);
  const playlist = masterPlaylist(ladder); assert.match(playlist, /RESOLUTION=1920x1080/); assert.match(playlist, /720p\/index\.m3u8/);
  assert.ok(renditionLadder({ width: 1280, height: 720, bitRate: 4_000_000 }).every((item) => item.height <= 720));
});

test("trickplay maps timestamps to deterministic sprite coordinates", () => {
  const value = trickplayVtt({ durationSeconds: 25, intervalSeconds: 10, tileWidth: 160, tileHeight: 90, columns: 2, rows: 2 });
  assert.match(value, /00:00:10\.000 --> 00:00:20\.000/); assert.match(value, /#xywh=160,0,160,90/);
});

test("library events remain root-relative and collapse under their parent", () => {
  const events = new LibraryEventCoalescer({ debounceMs: 0, ignored: [/\.novi-playback/] });
  const root = resolve("library-event-fixture");
  assert.equal(events.add("movies", root, join(root, "Movie", "file.mkv"), "changed"), true);
  assert.equal(events.add("movies", root, join(root, "Movie"), "changed"), true);
  assert.equal(events.add("movies", root, join(root, "..", "library-event-fixture-other", "secret"), "changed"), false);
  assert.equal(events.add("movies", root, join(root, ".novi-playback", "segment.ts"), "changed"), false);
  assert.deepEqual(events.drain().map((event) => event.relativePath), ["Movie"]);
});

test("reconciliation only marks missing files after a completed generation", () => {
  const rows = [{ rootKey: "movies", relativePath: "gone.mkv", scanGeneration: "old", missingSince: null }];
  assert.deepEqual(reconciliationUpdates(rows, [], "new", false), []);
  assert.equal(reconciliationUpdates(rows, [], "new", true)[0].state, "missing");
  assert.equal(needsProbe({ size: 10, modifiedMs: 1, probeVersion: 2 }, { size: 10, modifiedMs: 1 }, 2), false);
  assert.equal(sourceFingerprint({ rootKey: "movies", relativePath: "one.mkv", size: 10, modifiedMs: 1 }), "movies:one.mkv:10:1:");
});

test("probe normalization retains the stream facts required by planning", () => {
  const probe = normalizeProbe({ format: { duration: "60", bit_rate: "1000" }, streams: [{ index: 0, codec_name: "hevc", codec_type: "video", bits_per_raw_sample: "10", color_primaries: "bt2020", disposition: { default: 1 } }] });
  assert.equal(probe.probeVersion, 2); assert.equal(probe.streams[0].bitDepth, 10); assert.equal(probe.streams[0].colorPrimaries, "bt2020"); assert.equal(probe.streams[0].default, true);
});
