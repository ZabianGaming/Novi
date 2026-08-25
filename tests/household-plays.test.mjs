import assert from "node:assert/strict";
import { test } from "node:test";
import { householdPlays, tallyPlays, windowStart } from "../modules/discovery/household.ts";

const NOW = new Date("2026-08-25T00:00:00Z");
const daysAgo = (days) => new Date(NOW.getTime() - days * 86400000).toISOString();
const row = (tvdbId, days, mediaType = "series") => ({ mediaType, tvdbId, watchedAt: daysAgo(days) });

test("the window reaches back four weeks so this fortnight has one to be compared with", () => {
  assert.equal(windowStart(NOW), new Date("2026-07-28T00:00:00Z").toISOString());
});

test("plays from the last fortnight are counted as current", () => {
  const { current, previous } = tallyPlays([row(1, 0), row(1, 5), row(2, 13)], NOW);
  assert.equal(current["series:1"], 2);
  assert.equal(current["series:2"], 1);
  assert.deepEqual(previous, {});
});

test("plays from the fortnight before that are counted as the week to beat", () => {
  const { current, previous } = tallyPlays([row(1, 20), row(1, 27)], NOW);
  assert.deepEqual(current, {});
  assert.equal(previous["series:1"], 2);
});

test("plays older than four weeks no longer count at all", () => {
  const { current, previous } = tallyPlays([row(1, 40), row(1, 400)], NOW);
  assert.deepEqual(current, {});
  assert.deepEqual(previous, {});
});

test("movies and series are counted separately even at the same provider id", () => {
  const { current } = tallyPlays([row(9, 1, "series"), row(9, 1, "movie")], NOW);
  assert.equal(current["series:9"], 1);
  assert.equal(current["movie:9"], 1);
});

test("unusable rows are skipped rather than poisoning the chart", () => {
  const { current } = tallyPlays([{ mediaType: "series", tvdbId: null, watchedAt: daysAgo(1) }, { mediaType: "podcast", tvdbId: 3, watchedAt: daysAgo(1) }, { mediaType: "movie", tvdbId: 4, watchedAt: "not a date" }, row(5, 1)], NOW);
  assert.deepEqual(current, { "series:5": 1 });
});

test("with no database at all the chart still gets empty play counts", async () => {
  assert.deepEqual(await householdPlays(null, NOW), { current: {}, previous: {} });
});

test("a database that cannot be read never breaks the home page", async () => {
  const broken = { prepare() { throw new Error("no such table"); } };
  assert.deepEqual(await householdPlays(broken, NOW), { current: {}, previous: {} });
});

test("household plays are read once for the whole four week window", async () => {
  const asked = [];
  const database = { prepare(sql) { asked.push(sql); return { bind: (...values) => ({ all: async () => ({ results: [row(1, 2), row(2, 20)] }), values }) }; } };
  const { current, previous } = await householdPlays(database, NOW);
  assert.equal(asked.length, 1);
  assert.equal(current["series:1"], 1);
  assert.equal(previous["series:2"], 1);
});
