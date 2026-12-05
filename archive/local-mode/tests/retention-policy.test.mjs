import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveRetention } from "../modules/library/retention.ts";

const title = { id: "1", tvdbId: 9, mediaType: "series", scope: "title", seasonNumber: null, keep: true, title: "Show", year: null, imdbId: null };
const seasonOff = { id: "2", tvdbId: 9, mediaType: "series", scope: "season", seasonNumber: 2, keep: false, title: "Show", year: null, imdbId: null };
const seasonOn = { id: "3", tvdbId: 9, mediaType: "series", scope: "season", seasonNumber: 3, keep: true, title: "Show", year: null, imdbId: null };

test("with no policy at all the global default decides", () => {
  assert.equal(resolveRetention([], { seasonNumber: 1 }, "none"), false);
  assert.equal(resolveRetention([], { seasonNumber: 1 }, "all"), true);
});

test("a title policy applies to every season that has no policy of its own", () => {
  assert.equal(resolveRetention([title], { seasonNumber: 1 }, "none"), true);
  assert.equal(resolveRetention([title], { seasonNumber: 5 }, "none"), true);
});

test("a season policy overrides the title policy in both directions", () => {
  assert.equal(resolveRetention([title, seasonOff], { seasonNumber: 2 }, "none"), false);
  assert.equal(resolveRetention([seasonOn], { seasonNumber: 3 }, "none"), true);
});

test("a season policy does not leak onto other seasons", () => {
  assert.equal(resolveRetention([seasonOff], { seasonNumber: 4 }, "none"), false);
  assert.equal(resolveRetention([seasonOn], { seasonNumber: 4 }, "none"), false);
});

test("a movie has no season, so the title policy is the whole answer", () => {
  const movie = { ...title, mediaType: "movie", scope: "title" };
  assert.equal(resolveRetention([movie], {}, "none"), true);
  assert.equal(resolveRetention([{ ...movie, keep: false }], {}, "all"), false);
});

test("season zero is a real season and is not confused with no season", () => {
  const specials = { ...seasonOn, seasonNumber: 0, keep: false };
  assert.equal(resolveRetention([title, specials], { seasonNumber: 0 }, "none"), false);
  assert.equal(resolveRetention([title, specials], { seasonNumber: 1 }, "none"), true);
});
