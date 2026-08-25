import assert from "node:assert/strict";
import { test } from "node:test";
import { heatScore, playKey, rankTrending, weekIndex } from "../modules/discovery/trending.ts";

const NOW = new Date("2026-08-25T00:00:00Z");
const item = (tvdbId, extra = {}) => ({ tvdbId, mediaType: extra.mediaType ?? "movie", name: extra.name ?? `Title ${tvdbId}`, slug: null, imageUrl: "https://art/x.jpg", year: extra.year ?? "2020", overview: null, score: extra.score ?? 1000 });
const ids = (items) => items.map((entry) => entry.tvdbId);

test("a play key names a title the same way watch history does", () => {
  assert.equal(playKey({ mediaType: "series", tvdbId: 121361 }), "series:121361");
  assert.equal(playKey({ mediaType: "movie", tvdbId: 231 }), "movie:231");
});

test("the week index holds steady all week and advances exactly once a week", () => {
  const thursday = new Date("2026-01-01T00:00:00Z");
  const sameWeek = new Date("2026-01-07T23:59:00Z");
  const nextWeek = new Date("2026-01-08T00:00:00Z");
  assert.equal(weekIndex(sameWeek), weekIndex(thursday));
  assert.equal(weekIndex(nextWeek), weekIndex(thursday) + 1);
});

test("a better rated title runs hotter than a poorly rated one", () => {
  assert.ok(heatScore(item(1, { score: 500000 }), { now: NOW }) > heatScore(item(2, { score: 500 }), { now: NOW }));
});

test("a recent title runs hotter than an equally rated old one", () => {
  assert.ok(heatScore(item(1, { year: "2026" }), { now: NOW }) > heatScore(item(2, { year: "1998" }), { now: NOW }));
});

test("what the household actually watched this fortnight raises the heat", () => {
  const cold = heatScore(item(1), { now: NOW });
  const warm = heatScore(item(1), { now: NOW, plays: { "movie:1": 3 } });
  const hot = heatScore(item(1), { now: NOW, plays: { "movie:1": 9 } });
  assert.ok(warm > cold);
  assert.ok(hot > warm);
});

test("household plays can lift a modest title over one nobody here watched", () => {
  const watched = heatScore(item(1, { score: 1000, year: "2010" }), { now: NOW, plays: { "movie:1": 10 } });
  const ignored = heatScore(item(2, { score: 400000, year: "2010" }), { now: NOW });
  assert.ok(watched > ignored, `${watched} > ${ignored}`);
});

test("heat is capped so no single signal can run away with the chart", () => {
  const maximum = heatScore(item(1, { score: 99999999, year: "2026" }), { now: NOW, plays: { "movie:1": 999 } });
  assert.ok(maximum <= 100, `${maximum} <= 100`);
  assert.ok(heatScore(item(2, { score: 0, year: "1930" }), { now: NOW }) >= 0);
});

test("a title with no year is still ranked instead of crashing the chart", () => {
  assert.ok(Number.isFinite(heatScore(item(1, { year: null }), { now: NOW })));
});

test("the chart is identical every time it is built in the same week", () => {
  const pool = Array.from({ length: 12 }, (unused, index) => item(index + 1));
  const monday = rankTrending(pool, { now: new Date("2026-08-24T09:00:00Z") });
  const wednesday = rankTrending(pool, { now: new Date("2026-08-26T22:00:00Z") });
  assert.deepEqual(ids(monday), ids(wednesday));
});

test("the chart reshuffles from one week to the next", () => {
  const pool = Array.from({ length: 12 }, (unused, index) => item(index + 1));
  const thisWeek = rankTrending(pool, { now: NOW });
  const nextWeek = rankTrending(pool, { now: new Date("2026-09-02T00:00:00Z") });
  assert.notDeepEqual(ids(thisWeek), ids(nextWeek));
});

test("the weekly wobble never overturns a genuinely hotter title", () => {
  const chart = rankTrending([item(1, { score: 10 }), item(2, { score: 6000000, year: "2026" })], { now: NOW });
  assert.equal(chart[0].tvdbId, 2);
});

test("every charted title carries its rank and how it moved", () => {
  const chart = rankTrending([item(1, { score: 900000 }), item(2, { score: 400 })], { now: NOW });
  assert.deepEqual(chart.map((entry) => entry.rank), [1, 2]);
  for (const entry of chart) assert.ok(["new", "up", "down", "steady"].includes(entry.movement));
});

test("a title the household only started watching this week climbs the chart", () => {
  const pool = [item(1, { score: 30000 }), item(2, { score: 900 })];
  const chart = rankTrending(pool, { now: NOW, plays: { "movie:2": 12 }, previousPlays: {} });
  const climber = chart.find((entry) => entry.tvdbId === 2);
  assert.equal(climber.rank, 1);
  assert.equal(climber.movement, "up");
  assert.equal(climber.delta, 1);
});

test("movement always agrees with the rank a title held last week", () => {
  const chart = rankTrending([item(1), item(2), item(3), item(4)], { now: NOW, limit: 3 });
  assert.equal(chart.length, 3);
  for (const entry of chart) {
    if (entry.previousRank === null) { assert.equal(entry.movement, "new"); assert.equal(entry.delta, 0); continue; }
    assert.equal(entry.movement, entry.previousRank > entry.rank ? "up" : entry.previousRank < entry.rank ? "down" : "steady");
    assert.equal(entry.delta, entry.previousRank - entry.rank);
  }
});

test("the same title arriving twice is charted once", () => {
  const chart = rankTrending([item(5), item(5), { ...item(5), mediaType: "series" }], { now: NOW });
  assert.equal(chart.length, 2);
});

test("an empty catalog charts nothing instead of throwing", () => {
  assert.deepEqual(rankTrending([], { now: NOW }), []);
});

test("the heat a chart reports never contradicts the order it put titles in", () => {
  const pool = Array.from({ length: 18 }, (unused, index) => item(index + 1, { score: (index + 1) * 977, year: String(2010 + index % 15) }));
  const chart = rankTrending(pool, { now: NOW, plays: { "movie:4": 6, "movie:11": 2 } });
  for (let index = 1; index < chart.length; index += 1) assert.ok(chart[index - 1].heat >= chart[index].heat, `#${index} heat ${chart[index - 1].heat} < #${index + 1} heat ${chart[index].heat}`);
  for (const entry of chart) { assert.ok(entry.heat >= 0 && entry.heat <= 100, `${entry.heat} out of range`); }
});
