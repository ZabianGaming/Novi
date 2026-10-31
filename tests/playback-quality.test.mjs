import assert from "node:assert/strict";
import { test } from "node:test";
import { planPlayback } from "../modules/playback/planner.ts";
import { conservativeWebProfile } from "../modules/devices/profiles.ts";
import { playbackWorkerPlan } from "../modules/playback/worker-plan.ts";
import { createExecutionPlan } from "../services/ffmpeg-planner.mjs";
import { webPlaybackRequest, PlaybackSessionRequestError } from "../app/watch/session-request.ts";

const profile = conservativeWebProfile("device_quality_test");
const video = { index: 0, type: "video", codec: "hevc", width: 1920, height: 1080, bitDepth: 8, bitRate: 897_783 };
const audio = { index: 1, type: "audio", codec: "aac", channels: 2, language: "eng", isDefault: true };
const source = { id: "source_quality_test", provider: "torbox", container: "mkv", fingerprint: "quality-test", durationSeconds: 13, overallBitRate: 897_783, seekable: true, streams: [video, audio] };

test("web caption handling keeps PGS out of delivery without changing quality, audio or resume", async () => {
  const request = webPlaybackRequest("device_quality_test", 306, "original", 1);
  assert.equal(request.startPositionSeconds, 306); assert.equal(request.quality, "original"); assert.equal(request.audioStreamIndex, 1);
  const pgs = { index: 2, type: "subtitle", codec: "hdmv_pgs_subtitle", language: "eng", isDefault: true };
  const movie = { ...source, streams: [video, audio, pgs] };
  assert.equal((await planPlayback(movie, profile, { subtitleStreamIndex: 2 })).subtitle.action, "burn-in", "an explicit embedded selection must not silently disappear");
  const plan = await planPlayback(movie, profile, request, { adaptiveHls: false });
  assert.equal(plan.selectedSubtitleStream, null); assert.equal(plan.subtitle.action, "none");
  assert.doesNotThrow(() => createExecutionPlan(playbackWorkerPlan(plan, movie.durationSeconds), "movie.mkv", "index.m3u8"));
});

test("unsupported and unauthorized session requests stop instead of looping through compatibility", () => {
  for (const status of [400, 401, 403, 404, 409]) assert.equal(new PlaybackSessionRequestError(status, "Choose external subtitles.").canUseCompatibilityFallback, false);
  assert.equal(new PlaybackSessionRequestError(503, "Worker unavailable").canUseCompatibilityFallback, true);
  assert.match(new PlaybackSessionRequestError(409, { unsafe: "not a message" }).message, /Close the player/);
});

test("Auto keeps 1080p and gives H264 its own budget for a low-bitrate HEVC source", async () => {
  const plan = await planPlayback(source, profile, { quality: "auto" }, { adaptiveHls: false });
  assert.equal(plan.method, "video-transcode");
  assert.deepEqual(plan.renditions.map(({ width, height, bitRate }) => ({ width, height, bitRate })), [{ width: 1920, height: 1080, bitRate: 8_000_000 }]);
  const worker = playbackWorkerPlan(plan, source.durationSeconds);
  assert.equal(worker.preset, "veryfast");
  assert.equal(worker.durationSeconds, 13);
  const execution = createExecutionPlan(worker, "input.mkv", "index.m3u8");
  assert.equal(execution.onDemand, true);
  assert.equal(execution.args[execution.args.indexOf("-maxrate") + 1], "8000000");
  assert.equal(execution.args[execution.args.indexOf("-crf") + 1], "21");
  assert.ok(execution.args.includes("expr:gte(t,n_forced*6)"));
});

test("an explicit lower quality forces resizing even for a directly playable source", async () => {
  const compatible = { ...source, container: "mp4", streams: [{ ...video, codec: "h264" }, audio] };
  assert.equal((await planPlayback(compatible, profile)).method, "direct-play");
  const plan = await planPlayback(compatible, profile, { quality: 480 });
  assert.equal(plan.method, "video-transcode");
  assert.equal(plan.renditions[0].height, 480);
  assert.ok(plan.reasons.some(({ code }) => code === "requested-resolution-limit"));
});

test("a device resolution limit requires resizing and cannot reuse another resolution's job", async () => {
  const full = await planPlayback(source, profile, {}, { adaptiveHls: false });
  const small = await planPlayback(source, { ...profile, maxWidth: 1280, maxHeight: 720 }, {}, { adaptiveHls: false });
  assert.equal(small.renditions[0].height, 720);
  assert.notEqual(full.signature, small.signature);
  const compatible = { ...source, container: "mp4", streams: [{ ...video, codec: "h264" }, audio] };
  assert.equal((await planPlayback(compatible, { ...profile, maxWidth: 1280, maxHeight: 720 })).method, "video-transcode");
});

test("quality improvements still obey the server bitrate limit and never upscale", async () => {
  const plan = await planPlayback(source, profile, { quality: 2160 }, { maxBitRate: 2_000_000 });
  assert.ok(plan.renditions.every(({ width, height, bitRate }) => width <= 1920 && height <= 1080 && bitRate <= 2_000_000));
});

test("only fixed-boundary video conversions with a known runtime get a VOD timeline", () => {
  for (const input of [{ method: "remux", durationSeconds: 13 }, { method: "audio-transcode", durationSeconds: 13 }, { method: "video-transcode" }, { method: "video-transcode", durationSeconds: -1 }]) {
    assert.equal(createExecutionPlan(input, "input.mkv", "index.m3u8").onDemand, false);
  }
  const adaptive = createExecutionPlan({ method: "video-transcode", durationSeconds: 13, renditions: [{ id: "720p", width: 1280, height: 720, bitRate: 4_000_000 }, { id: "480p", width: 854, height: 480, bitRate: 1_500_000 }] }, "input.mkv", "%v/index.m3u8");
  assert.equal(adaptive.onDemand, true);
  assert.ok(adaptive.args.includes("-force_key_frames:v:0"));
  assert.ok(adaptive.args.includes("-force_key_frames:v:1"));
});

test("Safari's HEVC video copy is packaged as fMP4 while audio becomes AAC", async () => {
  const safari = { ...profile, supportsHdr10: true, directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264", "hevc"], audioCodecs: ["aac"] }] };
  const plan = await planPlayback({ ...source, streams: [{ ...video, bitDepth: 10 }, { ...audio, codec: "ac3", channels: 6 }] }, safari);
  assert.equal(plan.method, "audio-transcode");
  assert.equal(plan.video.codec, "hevc");
  const worker = playbackWorkerPlan(plan, source.durationSeconds);
  const execution = createExecutionPlan(worker, "input.mkv", "index.m3u8");
  for (const [flag, value] of [["-c:v", "copy"], ["-c:a", "aac"], ["-tag:v", "hvc1"], ["-hls_segment_type", "fmp4"], ["-hls_fmp4_init_filename", "init.mp4"], ["-hls_segment_filename", "segment-%05d.m4s"]]) {
    assert.equal(execution.args[execution.args.indexOf(flag) + 1], value);
  }
  assert.equal(execution.onDemand, false, "copied keyframes retain their actual variable segment timing");
});

test("HLG-capable clients can retain supported 10-bit video without requiring HDR10 support", async () => {
  const hlg = { ...profile, supportsHdr10: false, supportsHlg: true, directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["hevc"], audioCodecs: ["aac"] }] };
  const plan = await planPlayback({ ...source, container: "mp4", streams: [{ ...video, bitDepth: 10 }, audio] }, hlg);
  assert.equal(plan.video.action, "copy");
});


test("a browser decode failure can request H264 even when HEVC and audio-only conversion were preferred", async () => {
  const safari = { ...profile, supportsHdr10: true, directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264", "hevc"], audioCodecs: ["aac"] }] };
  const movie = { ...source, streams: [video, { ...audio, codec: "ac3", channels: 6 }] };
  assert.equal((await planPlayback(movie, safari)).method, "audio-transcode");
  const compatible = await planPlayback(movie, safari, { allowVideoStreamCopy: false }, { adaptiveHls: false });
  assert.equal(compatible.method, "video-transcode"); assert.equal(compatible.video.codec, "h264");
  assert.ok(compatible.reasons.some(reason => reason.code === "video-copy-disabled-by-client"));
  await assert.rejects(planPlayback(movie, safari, { allowVideoStreamCopy: false, allowTranscoding: false }), /No allowed playback method/);
});


test("provider-managed stream decisions cannot accidentally start a local encoder", async () => {
  const plan = await planPlayback(source, profile, {quality:"auto"}, {adaptiveHls:false});
  assert.throws(()=>playbackWorkerPlan({...plan,audio:{action:"provider",codec:"aac"}},source.durationSeconds),/Provider-managed/);
});
