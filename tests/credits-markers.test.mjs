import assert from "node:assert/strict";
import test from "node:test";
import { finalCreditsFromChapters, reviewedCredits } from "../modules/playback/credits-markers.ts";
import { episodeSuccessor } from "../modules/playback/episode-successor.ts";
import { armEpisodeEndAdvance, inNextEpisodeWindow } from "../app/watch/episode-end.ts";

const credits = { startSeconds: 1040, durationSeconds: 1200 };
const chapter = { title: "Final Credits", start: 1040, end: 1200 };

test("a probe can identify an explicitly labeled final credits chapter", () => {
  assert.deepEqual(finalCreditsFromChapters({ duration: 1200, chapters: [chapter] }), credits);
});

test("ambiguous credits and a later scene cannot trigger an early prompt", () => {
  assert.equal(finalCreditsFromChapters({ duration: 1200, chapters: [{ ...chapter, title: "Credits" }] }), undefined);
  assert.equal(finalCreditsFromChapters({ duration: 1200, chapters: [{ ...chapter, end: 1190 }] }), undefined);
  assert.equal(finalCreditsFromChapters({ duration: 1200, chapters: [chapter, { title: "Epilogue", start: 1170, end: 1200 }] }), undefined);
  assert.equal(finalCreditsFromChapters({ duration: 1200, chapters: [{ ...chapter, start: 200 }] }), undefined);
});

test("reviewed credits are scoped to the file and delivery timeline", () => {
  const entry = { itemId: "episode", sourceId: "file", timeline: "torbox-provider", ...credits };
  const config = JSON.stringify([entry]);
  assert.deepEqual(reviewedCredits(config, "episode", "file", "torbox-provider"), credits);
  assert.equal(reviewedCredits(config, "episode", "file", "original"), undefined);
  assert.equal(reviewedCredits(config, "episode", "alternate", "torbox-provider"), undefined);
  assert.equal(reviewedCredits(JSON.stringify([entry, entry]), "episode", "file", "torbox-provider"), undefined);
});

test("successor resolution respects released episode order and season boundaries", () => {
  const s1 = { seasonNumber: 1, episodeNumber: 10, aired: "2022-01-01" };
  const s2 = { seasonNumber: 2, episodeNumber: 1, aired: "2023-01-01" };
  assert.equal(episodeSuccessor([s1, s2], 0), s2);
  assert.equal(episodeSuccessor([s1, { ...s2, aired: "2999-01-01" }], 0), undefined);
  assert.equal(episodeSuccessor([s1, { ...s2, seasonNumber: 0 }], 0), undefined);
  assert.equal(episodeSuccessor([s1, { ...s2, seasonNumber: 3 }], 0), undefined);
  assert.equal(episodeSuccessor([s1, s2], -1), undefined);
});

test("Next Episode is offered only in the final minute of a known timeline", () => {
  assert.equal(inNextEpisodeWindow(1139.9, 1200), false);
  assert.equal(inNextEpisodeWindow(1140, 1200), true);
  assert.equal(inNextEpisodeWindow(0, 30), true);
  assert.equal(inNextEpisodeWindow(0, 0), false);
  assert.equal(inNextEpisodeWindow(1140, Infinity), false);
  assert.equal(inNextEpisodeWindow(NaN, 1200), false);
});

test("the browser advances once after the media finishes", () => {
  const page = new EventTarget(); page.hidden = false;
  const media = new EventTarget(); media.ended = false;
  let advanced = 0;
  const cleanup = armEpisodeEndAdvance(media, page, () => {}, () => { advanced++; });
  for (const event of ["timeupdate", "pause", "waiting", "ended"]) media.dispatchEvent(new Event(event));
  assert.equal(advanced, 0);
  media.ended = true;
  media.dispatchEvent(new Event("ended"));
  media.dispatchEvent(new Event("ended"));
  assert.equal(advanced, 1);
  cleanup();
});

test("a successor discovered at natural end can still advance", async () => {
  const page = new EventTarget(); page.hidden = false;
  const media = new EventTarget(); media.ended = true;
  const dispose = armEpisodeEndAdvance(media, page, () => {}, () => assert.fail("disposed playback advanced"));
  dispose();
  let advanced = 0;
  const cleanup = armEpisodeEndAdvance(media, page, () => {}, () => { advanced++; });
  await Promise.resolve();
  assert.equal(advanced, 1);
  cleanup();
});

test("a key, touch, seek or backgrounding disarms the browser's current autoplay offer", () => {
  for (const input of ["pointerdown", "keydown", "seeking", "visibilitychange"]) {
    const page = new EventTarget(); page.hidden = false;
    const media = new EventTarget(); media.ended = false;
    let cancelled = 0;
    const cleanup = armEpisodeEndAdvance(media, page, () => { cancelled++; }, () => assert.fail("unexpected advance"));
    if (input === "visibilitychange") page.hidden = true;
    (input === "seeking" ? media : page).dispatchEvent(new Event(input));
    media.ended = true;
    media.dispatchEvent(new Event("ended"));
    assert.equal(cancelled, 1);
    cleanup();
  }
});
