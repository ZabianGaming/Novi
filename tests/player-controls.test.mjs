import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlayerClickActions, skippedPosition } from "../app/watch/click-actions.ts";

test("a double click toggles fullscreen without changing playback", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] }); let playbackChanges = 0; let fullscreenChanges = 0;
  const actions = createPlayerClickActions(() => playbackChanges++, () => fullscreenChanges++);
  actions.click(1); context.mock.timers.tick(299); actions.click(2); actions.doubleClick(); context.mock.timers.tick(1000);
  assert.equal(playbackChanges, 0); assert.equal(fullscreenChanges, 1);
  actions.click(1); actions.click(2); actions.doubleClick(); context.mock.timers.tick(1000);
  assert.equal(playbackChanges, 0); assert.equal(fullscreenChanges, 2);
});

test("single and keyboard clicks toggle playback once and cleanup cancels pending clicks", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] }); let changes = 0;
  const actions = createPlayerClickActions(() => changes++, () => assert.fail("unexpected fullscreen"));
  actions.click(1); context.mock.timers.tick(299); assert.equal(changes, 0);
  context.mock.timers.tick(1); assert.equal(changes, 1);
  actions.click(0); assert.equal(changes, 2);
  actions.click(1); actions.cancel(); context.mock.timers.tick(1000); assert.equal(changes, 2);
});

test("15-second skips preserve exact offsets and clamp to the movie's bounds", () => {
  assert.equal(skippedPosition(30.25, 15, 100), 45.25);
  assert.equal(skippedPosition(30.25, -15, 100), 15.25);
  assert.equal(skippedPosition(5, -15, 100), 0);
  assert.equal(skippedPosition(95, 15, 100), 100);
  assert.equal(skippedPosition(30, 15, Infinity), 45);
});

test("repeated touch background taps hide/show controls without pausing or entering fullscreen", (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let visible = true; let playbackChanges = 0; let fullscreenChanges = 0;
  const actions = createPlayerClickActions(() => playbackChanges++, () => fullscreenChanges++, 500, () => { visible = !visible; });
  actions.click(1, "touch"); assert.equal(visible, false);
  actions.click(2, "touch"); assert.equal(visible, true);
  actions.doubleClick("touch"); context.mock.timers.tick(1000);
  assert.equal(playbackChanges, 0); assert.equal(fullscreenChanges, 0);
  actions.click(1); actions.click(1, "touch"); context.mock.timers.tick(1000);
  assert.equal(playbackChanges, 0, "touch interaction cancels a pending mouse playback toggle");
});

test("touch taps: single tap toggles after a wait, double tap skips by side, and bursts accumulate", async () => {
  const { createTouchTapSeek } = await import("../app/watch/click-actions.ts");
  let clock = 0; const timers = []; const log = [];
  const taps = createTouchTapSeek({
    toggle: () => log.push("toggle"), skip: seconds => log.push(`skip:${seconds}`), indicate: (side, seconds) => log.push(`show:${side}:${seconds}`),
    now: () => clock, schedule: (callback, delay) => { const timer = { callback, at: clock + delay }; timers.push(timer); return timer; },
    cancel: timer => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1); },
  });
  const advance = ms => { clock += ms; for (const timer of timers.splice(0)) if (timer.at <= clock) timer.callback(); else timers.push(timer); };
  taps.tap(1); advance(300);
  assert.deepEqual(log, ["toggle"]);
  log.length = 0;
  taps.tap(1); advance(150); taps.tap(1);
  assert.deepEqual(log, ["skip:15", "show:1:15"]);
  advance(200); taps.tap(1);
  assert.deepEqual(log.slice(2), ["skip:15", "show:1:30"]);
  advance(800); log.length = 0;
  taps.tap(-1); advance(100); taps.tap(-1); advance(400);
  assert.deepEqual(log, ["skip:-15", "show:-1:15"]);
  advance(800); log.length = 0;
  taps.tap(-1); advance(100); taps.tap(1); advance(400); // different sides never seek
  assert.deepEqual(log, ["toggle"]);
});
