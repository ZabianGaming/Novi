import assert from "node:assert/strict";
import test from "node:test";
import { creditsPromptStart, finalCreditsFromChapters, reviewedCredits, NEXT_EPISODE_COUNTDOWN } from "../modules/playback/credits-markers.ts";
import { episodeSuccessor } from "../modules/playback/episode-successor.ts";
import { runEpisodeCountdown } from "../app/watch/episode-countdown.ts";

const credits = { startSeconds: 1040, durationSeconds: 1200 };
const chapter = { title: "Final Credits", start: 1040, end: 1200 };

test("the prompt starts five seconds after valid terminal credits on a matching timeline", () => {
  assert.deepEqual(finalCreditsFromChapters({ duration: 1200, chapters: [chapter] }), credits);
  assert.equal(creditsPromptStart(credits, 1200), 1045);
  assert.equal(creditsPromptStart(credits, 1202), null);
  assert.equal(creditsPromptStart(credits, Infinity), null);
  assert.equal(NEXT_EPISODE_COUNTDOWN, 10);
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

test("the browser counts ten seconds of playback and advances once", context => {
  context.mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  const page = new EventTarget(); page.hidden = false;
  const media = new EventTarget(); media.readyState = 4;
  let remaining = 10000, advanced = 0;
  const cleanup = runEpisodeCountdown(media, page, remaining, value => { remaining = value; }, () => {}, () => { advanced++; }, Date.now);
  const tick = milliseconds => { for (let elapsed = 0; elapsed < milliseconds; elapsed += 100) context.mock.timers.tick(100); };
  tick(3000);
  media.paused = true; tick(2000); media.paused = false;
  media.readyState = 2; tick(1000); media.readyState = 4;
  assert.equal(remaining, 7000);
  tick(6900); assert.equal(advanced, 0);
  tick(100); assert.equal(advanced, 1);
  tick(1000); assert.equal(advanced, 1);
  cleanup();
});

test("a key, touch or seek during the browser countdown disarms autoplay", context => {
  context.mock.timers.enable({ apis: ["setInterval", "Date"], now: 0 });
  for (const input of ["pointerdown", "keydown", "seeking", "visibilitychange"]) {
    const page = new EventTarget(); page.hidden = false;
    const media = new EventTarget(); media.readyState = 4;
    let cancelled = 0;
    const cleanup = runEpisodeCountdown(media, page, 10000, () => {}, () => { cancelled++; }, () => assert.fail("unexpected advance"), Date.now);
    if (input === "visibilitychange") page.hidden = true;
    (input === "seeking" ? media : page).dispatchEvent(new Event(input));
    for (let elapsed = 0; elapsed < 11000; elapsed += 100) context.mock.timers.tick(100);
    assert.equal(cancelled, 1);
    cleanup();
  }
});
