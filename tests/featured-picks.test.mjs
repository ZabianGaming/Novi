import test from "node:test";
import assert from "node:assert/strict";
import { featuredPicks } from "../app/featured-picks.ts";

test("featured picks mix chart leaders and releases, exclude future releases and keep media identity", () => {
  const movie = { tvdbId: 1, mediaType: "movie", releaseDate: "2020-01-01" };
  const series = { tvdbId: 1, mediaType: "series", releaseDate: "2026-01-01" };
  const future = { tvdbId: 2, mediaType: "movie", releaseDate: "2027-01-01" };
  assert.deepEqual(featuredPicks([movie, series, future], [series, movie], "2026-10-12"), [movie, series]);
  const more = Array.from({ length: 12 }, (_, tvdbId) => ({ tvdbId, mediaType: "movie", releaseDate: null }));
  assert.equal(featuredPicks(more, [], "2026-10-12").length, 8);
  assert.deepEqual(featuredPicks([], [], "2026-10-12"), []);
});
