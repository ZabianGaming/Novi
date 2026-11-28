import assert from "node:assert/strict";
import test from "node:test";
import { introFromChapters, introSkipDecision, reviewedIntro } from "../modules/playback/intro-markers.ts";

const marker = { startSeconds: 15, endSeconds: 35, durationSeconds: 1200 };

test("a named intro leaves the cold open and a two-second lead-in", () => {
  const probe = { duration: 1200, chapters: [
    { title: "Recap", start: 0, end: 15 },
    { title: " Opening Credits ", start: 15, end: 35 },
  ] };
  assert.deepEqual(introFromChapters(probe), marker);
  assert.equal(introSkipDecision(marker, 14.9, 1200), "before-intro");
  assert.equal(introSkipDecision(marker, 15, 1200), 33);
  assert.equal(introSkipDecision(marker, 32.9, 1200), 33);
  assert.equal(introSkipDecision(marker, 33, 1200), "after-intro");
  assert.equal(introSkipDecision(marker, 15, 1230), "duration-mismatch");
  assert.equal(introSkipDecision(marker, 15, Infinity), "timeline-unavailable");
  assert.equal(introSkipDecision(undefined, 15, 1200), "no-marker");
  assert.equal(introSkipDecision({ ...marker, endSeconds: 16 }, 15, 1200), "invalid-marker");
  assert.equal(introSkipDecision({ ...marker, startSeconds: 0 }, 0, 1200), 33);
});

test("ambiguous names, malformed times, and missing bounds do not produce an intro", () => {
  const chapter = { title: "Intro", start: 15, end: 35 };
  for (const chapters of [[chapter, chapter], [{ ...chapter, title: "Distributor Intro" }], [{ ...chapter, end: 1230 }], [{ ...chapter, end: 140 }], [{ ...chapter, start: 33 }]]) {
    assert.equal(introFromChapters({ duration: 1200, chapters }), undefined);
  }
  assert.equal(introFromChapters({ duration: null, chapters: [chapter] }), undefined);
});

test("reviewed markers identify one episode and source", () => {
  const entry = { itemId: "ep", sourceId: "original", ...marker };
  const config = JSON.stringify([entry]);
  assert.deepEqual(reviewedIntro(config, "ep", "original"), marker);
  assert.equal(reviewedIntro(config, "ep", "replacement"), undefined);
  assert.equal(reviewedIntro(config, "other-ep", "original"), undefined);
  assert.equal(reviewedIntro(config, "ep", "original", "torbox-provider"), undefined);
  const conversion = { ...entry, timeline: "torbox-provider", durationSeconds: 1202 };
  assert.equal(reviewedIntro(JSON.stringify([conversion]), "ep", "original"), undefined);
  assert.deepEqual(reviewedIntro(JSON.stringify([entry, conversion]), "ep", "original", "torbox-provider"), { ...marker, durationSeconds: 1202 });
  assert.equal(reviewedIntro(JSON.stringify([entry, entry]), "ep", "original"), undefined);
  assert.equal(reviewedIntro("{invalid", "ep", "original"), undefined);
});
