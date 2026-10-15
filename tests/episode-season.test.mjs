import assert from "node:assert/strict";
import test from "node:test";
import { preferredSeason } from "../app/title/episode-season.ts";

const progress = { mediaType: "series", tvdbId: 10, completed: false, playbackHref: "/watch/1/0", positionSeconds: 300, durationSeconds: 1800, seasonNumber: 2, watchedAt: "2026-10-12T10:00:00Z" };

test("explicit continuation season, including Specials, wins over resume history", () => {
  assert.equal(preferredSeason([2, 0, 1], 1, 10, [progress]), 1);
  assert.equal(preferredSeason([2, 0, 1], 0, 10, [progress]), 0);
});

test("episode browsing opens the latest resumable season of this series", () => {
  assert.equal(preferredSeason([3, 2, 1, 0], null, 10, [progress, { ...progress, seasonNumber: 3, watchedAt: "2026-10-12T11:00:00Z" }]), 3);
  for (const invalid of [{ ...progress, tvdbId: 11 }, { ...progress, positionSeconds: 59.99 }, { ...progress, completed: true }, { ...progress, playbackHref: null }, { ...progress, positionSeconds: 1800 }, { ...progress, seasonNumber: 99 }]) assert.equal(preferredSeason([2, 1, 0], null, 10, [invalid]), 1);
});

test("new viewers start with Season 1 and missing or special-only guides remain usable", () => {
  assert.equal(preferredSeason([3, 2, 0, 1], null, 10), 1);
  assert.equal(preferredSeason([0], null, 10), 0);
  assert.equal(preferredSeason([], null, 10), null);
  assert.equal(preferredSeason([2, 1], 99, 10), 1);
});
