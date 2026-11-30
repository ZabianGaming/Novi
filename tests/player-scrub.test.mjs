import assert from "node:assert/strict";
import test from "node:test";
import { createScrubber } from "../app/watch/scrub.ts";

function fakeMedia({ paused = false, fastSeek = true } = {}) {
  const listeners = new Map(), log = [];
  const media = {
    currentTime: 100, paused, seeking: false,
    pause() { this.paused = true; log.push("pause"); },
    play() { this.paused = false; log.push("play"); return Promise.resolve(); },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
    seeked() { this.seeking = false; listeners.get("seeked")?.(); },
  };
  if (fastSeek) media.fastSeek = time => { media.currentTime = time; media.seeking = true; log.push(`fast:${time}`); };
  return { media, log, listeners };
}

function harness() {
  let clock = 0; const timers = [];
  const commits = [];
  const scrubber = createScrubber({
    commit: time => { commits.push(time); return true; },
    now: () => clock,
    schedule: (callback, delay) => { const timer = { callback, at: clock + delay }; timers.push(timer); return timer; },
    cancel: timer => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1); },
  });
  const advance = ms => { clock += ms; for (const timer of timers.splice(0).filter(entry => entry.at <= clock)) timer.callback(); };
  return { scrubber, commits, advance, timers };
}

test("scrubbing pauses, follows the drag with paced keyframe seeks, then commits and resumes", () => {
  const { scrubber, commits, advance } = harness();
  const { media, log } = fakeMedia();
  scrubber.begin(media, 100);
  assert.equal(scrubber.active, true);
  assert.deepEqual(log, ["pause"]);
  scrubber.move(200);
  assert.deepEqual(log, ["pause", "fast:200"]);
  scrubber.move(300); scrubber.move(400); // still seeking: wait for seeked
  assert.equal(log.length, 2);
  media.seeked(); // landed, but the interval has not passed
  assert.equal(log.length, 2);
  advance(200);
  assert.deepEqual(log.slice(2), ["fast:400"]); // only the latest target
  assert.equal(scrubber.position, 400);
  scrubber.move(450);
  assert.equal(scrubber.end(), true);
  assert.deepEqual(commits, [450]);
  assert.equal(log.at(-1), "play");
  assert.equal(scrubber.active, false);
  assert.equal(scrubber.position, null);
});

test("a press without movement leaves playback untouched, and paused video stays paused", () => {
  const { scrubber, commits } = harness();
  const { media, log } = fakeMedia({ paused: true });
  scrubber.begin(media, 100);
  scrubber.end();
  assert.deepEqual(commits, []);
  assert.deepEqual(log, []);
});

test("without fastSeek, previews set currentTime; release seeks exactly", () => {
  const { scrubber, commits } = harness();
  const { media, listeners } = fakeMedia({ fastSeek: false });
  scrubber.begin(media, 10);
  scrubber.move(55.5);
  assert.equal(media.currentTime, 55.5);
  scrubber.end();
  assert.deepEqual(commits, [55.5]);
  assert.equal(listeners.has("seeked"), false);
});
