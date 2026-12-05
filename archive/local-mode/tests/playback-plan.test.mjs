import assert from "node:assert/strict";
import { test } from "node:test";
import { SEGMENT_SECONDS, segmentIndex, segmentName, transcodePlan, vodPlaylist } from "../services/playback-plan.mjs";

test("vodPlaylist ends the playlist so players treat it as on-demand, not live", () => {
  const playlist = vodPlaylist(60, 6);
  assert.match(playlist, /^#EXTM3U\n/);
  assert.match(playlist, /#EXT-X-PLAYLIST-TYPE:VOD\n/);
  assert.match(playlist, /#EXT-X-ENDLIST\n?$/);
  assert.doesNotMatch(playlist, /#EXT-X-PLAYLIST-TYPE:EVENT/);
});

test("vodPlaylist declares the whole runtime before any of it is transcoded", () => {
  const playlist = vodPlaylist(60, 6);
  const total = [...playlist.matchAll(/#EXTINF:([\d.]+),/g)].reduce((sum, match) => sum + Number(match[1]), 0);
  assert.equal(Math.round(total), 60);
  assert.equal([...playlist.matchAll(/^segment-\d{5}\.ts$/gm)].length, 10);
});

test("vodPlaylist gives the final short segment its real remainder duration", () => {
  const playlist = vodPlaylist(65, 6);
  const durations = [...playlist.matchAll(/#EXTINF:([\d.]+),/g)].map((match) => Number(match[1]));
  assert.equal(durations.length, 11);
  assert.equal(durations.at(-1), 5);
  assert.equal(Math.round(durations.reduce((sum, value) => sum + value, 0)), 65);
});

test("vodPlaylist targets a duration no shorter than its longest segment", () => {
  assert.match(vodPlaylist(65, 6), /#EXT-X-TARGETDURATION:6\n/);
});

test("segment names round-trip to their index", () => {
  assert.equal(segmentName(0), "segment-00000.ts");
  assert.equal(segmentName(347), "segment-00347.ts");
  assert.equal(segmentIndex("segment-00347.ts"), 347);
  assert.equal(segmentIndex("index.m3u8"), null);
});

test("transcodePlan waits when the requested segment is already on disk", () => {
  assert.deepEqual(transcodePlan({ requested: 4, running: true, startIndex: 0, readyIndex: 9 }), { action: "wait" });
});

test("transcodePlan waits when the encoder is close behind the requested segment", () => {
  assert.deepEqual(transcodePlan({ requested: 11, running: true, startIndex: 0, readyIndex: 9 }), { action: "wait" });
});

test("transcodePlan restarts at the requested segment when the user seeks far ahead", () => {
  assert.deepEqual(transcodePlan({ requested: 400, running: true, startIndex: 0, readyIndex: 9 }), { action: "restart", startIndex: 400 });
});

test("transcodePlan restarts when the user seeks behind the current window", () => {
  assert.deepEqual(transcodePlan({ requested: 5, running: true, startIndex: 100, readyIndex: 140 }), { action: "restart", startIndex: 5 });
});

test("transcodePlan starts an encoder when none is running", () => {
  assert.deepEqual(transcodePlan({ requested: 0, running: false, startIndex: null, readyIndex: null }), { action: "restart", startIndex: 0 });
});

test("segment length is a whole number of seconds so the synthetic playlist stays exact", () => {
  assert.equal(SEGMENT_SECONDS, Math.floor(SEGMENT_SECONDS));
});
