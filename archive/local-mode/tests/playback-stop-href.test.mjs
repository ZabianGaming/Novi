import assert from "node:assert/strict";
import { test } from "node:test";
import { playbackStopHref } from "../modules/playback/stop-href.ts";

test("a provider stream is released through its own playback session", () => {
  assert.equal(playbackStopHref("/api/v1/playback/torbox/81320661/2/hls/index.m3u8"), "/api/v1/playback/torbox/81320661/2");
});

test("a local asset stream is released through its own playback session", () => {
  assert.equal(playbackStopHref("/api/v1/playback/assets/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/hls/index.m3u8"), "/api/v1/playback/assets/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
});

test("nothing is released when compatible delivery was never prepared", () => {
  assert.equal(playbackStopHref(undefined), null);
  assert.equal(playbackStopHref(""), null);
});

test("an unexpected delivery path is not turned into a stop request", () => {
  assert.equal(playbackStopHref("https://example.test/api/v1/playback/torbox/1/2/hls/index.m3u8"), null);
  assert.equal(playbackStopHref("/api/v1/playback/torbox/1/2/hls/segment-00001.ts"), null);
});
