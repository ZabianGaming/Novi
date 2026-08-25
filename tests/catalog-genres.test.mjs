import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOG_GENRES, findGenre, findGenreByName, genreFilterPath } from "../modules/tvdb/genres.ts";

test("the browsable categories cover what a household actually looks for", () => {
  const slugs = CATALOG_GENRES.map((genre) => genre.slug);
  for (const expected of ["action", "adventure", "anime", "comedy", "crime", "documentary", "drama", "family", "fantasy", "horror", "mystery", "romance", "science-fiction", "thriller", "war", "western"]) {
    assert.ok(slugs.includes(expected), `missing category ${expected}`);
  }
});

test("every category is unique and carries a real TheTVDB genre id", () => {
  assert.equal(new Set(CATALOG_GENRES.map((genre) => genre.slug)).size, CATALOG_GENRES.length);
  assert.equal(new Set(CATALOG_GENRES.map((genre) => genre.tvdbId)).size, CATALOG_GENRES.length);
  for (const genre of CATALOG_GENRES) {
    assert.ok(Number.isInteger(genre.tvdbId) && genre.tvdbId > 0, `${genre.slug} has no genre id`);
    assert.ok(genre.name.length > 0);
  }
});

test("categories are found by slug regardless of how they were typed", () => {
  assert.equal(findGenre("action")?.tvdbId, 19);
  assert.equal(findGenre("  Action  ")?.name, "Action");
  assert.equal(findGenre("science-fiction")?.tvdbId, 2);
  assert.equal(findGenre("anime")?.tvdbId, 27);
});

test("an unknown category is reported as missing rather than guessed", () => {
  assert.equal(findGenre("bananas"), null);
  assert.equal(findGenre(""), null);
});

test("a category filter asks the provider for the most popular titles first", () => {
  assert.equal(genreFilterPath(findGenre("action"), "series", 0), "series/filter?country=usa&lang=eng&genre=19&sort=score&sortType=desc&page=0");
  assert.equal(genreFilterPath(findGenre("horror"), "movie", 2), "movies/filter?country=usa&lang=eng&genre=6&sort=score&sortType=desc&page=2");
});

test("worldwide categories drop the country filter that would hide most of the catalog", () => {
  assert.equal(genreFilterPath(findGenre("anime"), "series", 0), "series/filter?lang=eng&genre=27&sort=score&sortType=desc&page=0");
  assert.equal(findGenre("anime").worldwide, true);
  assert.equal(findGenre("action").worldwide, false);
});

test("provider genre names map back to browsable categories", () => {
  assert.equal(findGenreByName("Science Fiction")?.slug, "science-fiction");
  assert.equal(findGenreByName("crime")?.slug, "crime");
  assert.equal(findGenreByName(" Anime ")?.slug, "anime");
});

test("a genre this server does not browse by maps to nothing", () => {
  assert.equal(findGenreByName("Talk Show"), null);
  assert.equal(findGenreByName(""), null);
});
