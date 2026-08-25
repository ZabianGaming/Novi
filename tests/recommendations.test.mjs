import assert from "node:assert/strict";
import { test } from "node:test";
import { recommendTitles, tasteProfile } from "../modules/discovery/recommend.ts";

const NOW = new Date("2026-08-25T00:00:00Z");
const daysAgo = (days) => new Date(NOW.getTime() - days * 86400000).toISOString();
const watched = (name, extra = {}) => ({ key: extra.key ?? `${extra.mediaType ?? "series"}:${extra.tvdbId ?? 1}`, tvdbId: extra.tvdbId ?? 1, mediaType: extra.mediaType ?? "series", name, year: extra.year ?? "2020", completed: extra.completed ?? true, positionSeconds: extra.positionSeconds ?? 600, durationSeconds: extra.durationSeconds ?? 1200, watchedAt: extra.watchedAt ?? daysAgo(1) });
const candidate = (tvdbId, genres, extra = {}) => ({ tvdbId, mediaType: extra.mediaType ?? "series", name: extra.name ?? `Candidate ${tvdbId}`, slug: null, imageUrl: "https://art/x.jpg", year: extra.year ?? "2020", overview: null, score: extra.score ?? 1000, genres });
const ids = (items) => items.map((entry) => entry.tvdbId);

test("with nothing watched there is no taste to profile", () => {
  const profile = tasteProfile([], new Map(), { now: NOW });
  assert.equal(profile.genres.length, 0);
  assert.equal(profile.watched.size, 0);
});

test("the genres of watched titles become weighted tastes, strongest first", () => {
  const genres = new Map([["series:1", ["Crime", "Drama"]], ["series:2", ["Crime", "Thriller"]]]);
  const profile = tasteProfile([watched("Breaking Bad", { tvdbId: 1 }), watched("Ozark", { tvdbId: 2 })], genres, { now: NOW });
  assert.equal(profile.genres[0].name, "Crime");
  assert.ok(profile.genres[0].weight > profile.genres[1].weight);
});

test("a title watched last night counts for more than one watched last year", () => {
  const genres = new Map([["series:1", ["Comedy"]], ["series:2", ["Horror"]]]);
  const profile = tasteProfile([watched("Recent", { tvdbId: 1, watchedAt: daysAgo(1) }), watched("Ancient", { tvdbId: 2, watchedAt: daysAgo(400) })], genres, { now: NOW });
  assert.equal(profile.genres[0].name, "Comedy");
});

test("a title actually finished counts for more than one abandoned early", () => {
  const genres = new Map([["series:1", ["Comedy"]], ["series:2", ["Horror"]]]);
  const profile = tasteProfile([
    watched("Finished", { tvdbId: 1, completed: true, watchedAt: daysAgo(2) }),
    watched("Bailed", { tvdbId: 2, completed: false, positionSeconds: 60, durationSeconds: 3600, watchedAt: daysAgo(2) }),
  ], genres, { now: NOW });
  assert.equal(profile.genres[0].name, "Comedy");
});

test("the profile learns whether this viewer leans to series or movies", () => {
  const seriesLeaning = tasteProfile([watched("A", { tvdbId: 1 }), watched("B", { tvdbId: 2 }), watched("C", { tvdbId: 3, mediaType: "movie" })], new Map(), { now: NOW });
  assert.equal(seriesLeaning.preferredMediaType, "series");
  const movieLeaning = tasteProfile([watched("A", { tvdbId: 1, mediaType: "movie" }), watched("B", { tvdbId: 2, mediaType: "movie" }), watched("C", { tvdbId: 3 })], new Map(), { now: NOW });
  assert.equal(movieLeaning.preferredMediaType, "movie");
});

test("the profile remembers every title already watched so it is never re-offered", () => {
  const profile = tasteProfile([watched("Seen", { tvdbId: 42, mediaType: "movie" })], new Map(), { now: NOW });
  assert.ok(profile.watched.has("movie:42"));
});

test("candidates sharing the viewer's strongest genre come first", () => {
  const profile = tasteProfile([watched("Breaking Bad", { tvdbId: 1 })], new Map([["series:1", ["Crime", "Drama"]]]), { now: NOW });
  const results = recommendTitles([candidate(10, ["Comedy"]), candidate(11, ["Crime"]), candidate(12, ["Drama"])], profile);
  assert.equal(ids(results)[0], 11);
});

test("a candidate matching several tastes beats one matching a single taste", () => {
  const profile = tasteProfile([watched("Breaking Bad", { tvdbId: 1 })], new Map([["series:1", ["Crime", "Drama"]]]), { now: NOW });
  const results = recommendTitles([candidate(11, ["Crime"]), candidate(13, ["Crime", "Drama"])], profile);
  assert.equal(ids(results)[0], 13);
});

test("already watched titles are never recommended back", () => {
  const profile = tasteProfile([watched("Breaking Bad", { tvdbId: 1 })], new Map([["series:1", ["Crime"]]]), { now: NOW });
  const results = recommendTitles([candidate(1, ["Crime"]), candidate(11, ["Crime"])], profile);
  assert.deepEqual(ids(results), [11]);
});

test("each recommendation says which watched title earned it a place", () => {
  const profile = tasteProfile([watched("Breaking Bad", { tvdbId: 1 })], new Map([["series:1", ["Crime", "Drama"]]]), { now: NOW });
  const [best] = recommendTitles([candidate(11, ["Crime"])], profile);
  assert.equal(best.reason, "Because you watched Breaking Bad");
  assert.deepEqual(best.matchedGenres, ["Crime"]);
});

test("a viewer with no watch history gets nothing rather than noise", () => {
  const profile = tasteProfile([], new Map(), { now: NOW });
  assert.deepEqual(recommendTitles([candidate(11, ["Crime"])], profile), []);
});

test("candidates sharing no taste at all are left out", () => {
  const profile = tasteProfile([watched("Breaking Bad", { tvdbId: 1 })], new Map([["series:1", ["Crime"]]]), { now: NOW });
  assert.deepEqual(ids(recommendTitles([candidate(11, ["Cooking"]), candidate(12, ["Crime"])], profile)), [12]);
});

test("between equal genre matches the viewer's preferred format wins", () => {
  const profile = tasteProfile([watched("A", { tvdbId: 1 }), watched("B", { tvdbId: 2 })], new Map([["series:1", ["Crime"]], ["series:2", ["Crime"]]]), { now: NOW });
  const results = recommendTitles([candidate(11, ["Crime"], { mediaType: "movie" }), candidate(12, ["Crime"], { mediaType: "series" })], profile);
  assert.equal(ids(results)[0], 12);
});

test("the same candidate arriving from two genre queries is offered once", () => {
  const profile = tasteProfile([watched("Breaking Bad", { tvdbId: 1 })], new Map([["series:1", ["Crime", "Drama"]]]), { now: NOW });
  const results = recommendTitles([candidate(11, ["Crime"]), candidate(11, ["Drama"])], profile);
  assert.equal(results.length, 1);
});

test("recommendations honour the requested size", () => {
  const profile = tasteProfile([watched("Breaking Bad", { tvdbId: 1 })], new Map([["series:1", ["Crime"]]]), { now: NOW });
  const many = Array.from({ length: 40 }, (unused, index) => candidate(index + 10, ["Crime"]));
  assert.equal(recommendTitles(many, profile, { limit: 12 }).length, 12);
});
