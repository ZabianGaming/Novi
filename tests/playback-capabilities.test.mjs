import assert from "node:assert/strict";
import { test } from "node:test";
import { decidePlayback } from "../modules/playback/capabilities.ts";

const video = { index: 0, codecType: "video", codecName: "h264", level: 41, width: 1920, height: 1080 };
const audio = { index: 1, codecType: "audio", codecName: "aac", channels: 2 };

test("compatible MP4 selects direct play", () => assert.deepEqual(decidePlayback({ container: "mov,mp4", fileName: "movie.mp4", streams: [video, audio] }).method, "direct-play"));
test("compatible streams in MKV select direct stream", () => assert.deepEqual(decidePlayback({ container: "matroska", fileName: "movie.mkv", streams: [video, audio] }).method, "direct-stream"));
test("unsupported audio preserves video through audio transcode", () => {
  const decision = decidePlayback({ container: "mp4", streams: [video, { ...audio, codecName: "dts", channels: 6 }] });
  assert.equal(decision.method, "audio-transcode");
  assert.ok(decision.reasons.includes("audio-codec-unsupported"));
});
test("HEVC or HDR requires video transcoding with an explanation", () => {
  const decision = decidePlayback({ container: "mp4", streams: [{ ...video, codecName: "hevc", colorTransfer: "smpte2084" }, audio] });
  assert.equal(decision.method, "video-transcode");
  assert.deepEqual(decision.reasons, ["video-codec-unsupported", "hdr-unsupported"]);
});
test("missing probe data fails safely into compatible delivery", () => {
  const decision = decidePlayback({ container: "mp4", streams: [] });
  assert.equal(decision.method, "video-transcode");
  assert.ok(decision.reasons.includes("media-probe-incomplete"));
});
