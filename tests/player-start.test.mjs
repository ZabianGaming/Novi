import assert from "node:assert/strict";
import { test } from "node:test";
import { attemptPlayback } from "../app/watch/playback-start.ts";

test("Play calls the media element synchronously within the user's button gesture", async () => {
  let called = false;
  const promise = attemptPlayback({ play() { called = true; return Promise.resolve(); } });
  assert.equal(called, true, "a timer or deferred call would lose Safari user activation");
  assert.equal(await promise, "started");
});

test("autoplay denial is distinguished from source errors and interrupted loads", async () => {
  for (const [name, expected] of [["NotAllowedError", "blocked"], ["AbortError", "interrupted"], ["NotSupportedError", "failed"]]) {
    assert.equal(await attemptPlayback({ play: () => Promise.reject(new DOMException("fixture", name)) }), expected);
  }
});

test("a user can start playback after the initial autoplay request was denied", async () => {
  let gesture = false;
  const media = { play: () => gesture ? Promise.resolve() : Promise.reject(new DOMException("Tap required", "NotAllowedError")) };
  assert.equal(await attemptPlayback(media), "blocked");
  gesture = true;
  assert.equal(await attemptPlayback(media), "started");
});
