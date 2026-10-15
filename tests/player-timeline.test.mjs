import assert from "node:assert/strict";
import test from "node:test";
import { observePlaybackTimeline, playbackTimeline, seekPlayback } from "../app/watch/timeline.ts";
import { validatePlaybackDiagnostics } from "../modules/playback/client-diagnostics.ts";

test("native HLS with an unknown duration retains the full source timeline and actual position", () => {
  for (const duration of [Infinity, NaN, 0, 60]) {
    assert.deepEqual(playbackTimeline({ currentTime: 149, duration }, 6888.756), { duration: 6888.756, position: 149, sliderPosition: 149 });
  }
});

test("direct files use their duration; invalid times never leak into range controls", () => {
  assert.deepEqual(playbackTimeline({ currentTime: 120, duration: 600 }), { duration: 600, position: 120, sliderPosition: 120 });
  assert.deepEqual(playbackTimeline({ currentTime: NaN, duration: Infinity }, -1), { duration: 0, position: 0, sliderPosition: 0 });
  assert.equal(playbackTimeline({ currentTime: 601, duration: 600 }).sliderPosition, 600);
});

test("scrubbing and skips seek real seconds even when the HLS playlist reports zero or Infinity", () => {
  for (const duration of [0, Infinity, NaN, 60]) {
    const media = { currentTime: 149, duration };
    assert.equal(seekPlayback(media, 1800, 6888.756), true);
    assert.equal(media.currentTime, 1800);
    seekPlayback(media, media.currentTime + 15, 6888.756);
    assert.equal(media.currentTime, 1815);
    seekPlayback(media, -15, 6888.756); assert.equal(media.currentTime, 0);
    seekPlayback(media, 8000, 6888.756); assert.equal(media.currentTime, 6888.756);
  }
});

test("a browser-rejected seek and invalid input leave actual position unchanged", () => {
  const media = { duration: Infinity, get currentTime() { return 150; }, set currentTime(_value) { throw new Error("not ready"); } };
  assert.equal(seekPlayback(media, 1800, 6000), false);
  assert.equal(seekPlayback(media, NaN, 6000), false);
  assert.equal(media.currentTime, 150);
});

test("timeline refreshes without timeupdate events, reacts to duration changes, and cleans up", (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const media = Object.assign(new EventTarget(), { currentTime: 0, duration: Infinity });
  const snapshots = [];
  const dispose = observePlaybackTimeline(media, () => snapshots.push(playbackTimeline(media)));
  media.currentTime = 149;
  context.mock.timers.tick(500);
  assert.equal(snapshots.at(-1).position, 149);
  media.duration = 6888.756;
  media.dispatchEvent(new Event("durationchange"));
  assert.equal(snapshots.at(-1).duration, 6888.756);
  dispose(); const count = snapshots.length;
  context.mock.timers.tick(2000); media.dispatchEvent(new Event("timeupdate"));
  assert.equal(snapshots.length, count);
});

test("seek diagnostics preserve requested seconds without URLs or raw errors", () => {
  const [event] = validatePlaybackDiagnostics({ events: [{ event: "seek-requested", requestedPosition: 1800, position: 149, sourceUrl: "private", errorMessage: "private" }] });
  assert.deepEqual(event, { event: "seek-requested", detail: { requestedPosition: 1800, position: 149 } });
});
