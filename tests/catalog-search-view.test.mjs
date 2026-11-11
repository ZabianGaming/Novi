import assert from "node:assert/strict";
import test from "node:test";
import { catalogCompletions, matchingPlaylists } from "../app/catalog-search-view.ts";

test("playlist reinforcement matches only whole phrases in public names, folding accents and case", () => {
  const playlist = (id, name, extra = {}) => ({ id, name, isPublic: true, itemCount: 20, ...extra });
  const rows = [
    playlist("marvel", "Marvel Movies", { description: "Iron Man", items: [{ title: "Iron Man" }] }),
    playlist("iron-movies", "Iron Man Movies"), playlist("iron", "Iron Man"),
    playlist("pokemon", "Pokémon Movies"), playlist("private", "Iron Man", { isPublic: false }),
    playlist("partial", "Iron Mansion"), playlist("reordered", "Man of Iron"),
  ];
  assert.deepEqual(matchingPlaylists("IRON MAN", rows).map(row => row.id), ["iron", "iron-movies"]);
  assert.deepEqual(matchingPlaylists("marvel", rows).map(row => row.id), ["marvel"]);
  assert.deepEqual(matchingPlaylists("pokemon", rows).map(row => row.id), ["pokemon"]);
  assert.deepEqual(matchingPlaylists("Pokémon", rows).map(row => row.id), ["pokemon"]);
  assert.deepEqual(matchingPlaylists("iron mans", rows), []);
  assert.deepEqual(matchingPlaylists("!!!", rows), []);
  assert.deepEqual(matchingPlaylists("i", rows), []);
});

test("playlist matches require a contiguous phrase and cap the inline results at two", () => {
  const rows = ["Iron Man Returns", "Iron Man", "Iron Man Movies", "Iron Great Man"].map((name, index) => ({ id: String(index), name, isPublic: true }));
  assert.deepEqual(matchingPlaylists("iron-man", rows).map(row => row.name), ["Iron Man", "Iron Man Movies"]);
});

test("TV franchise playlists appear in public search alongside movie collections", () => {
  const series = { id: "collection_series_example", name: "The Example Franchise", isPublic: true, publicKind: "series" };
  const movie = { id: "collection_example", name: "Example Movies", isPublic: true, publicKind: "movie" };
  assert.deepEqual(matchingPlaylists("example", [series, movie]), [movie, series]);
});

test("mobile completions use actual matching names, deduplicate spellings and cap the list", () => {
  assert.deepEqual(catalogCompletions("spider", ["Spider", "Spider-Man", "spider man", "Dune", "Spider-Verse", "Spider Noir", "Spider Woman", "Spider Extra"]), ["spider", "Spider-Man", "Spider-Verse", "Spider Noir", "Spider Woman"]);
  assert.deepEqual(catalogCompletions("leon", ["Léon", "Leon: The Professional", "Alien"]), ["leon", "Leon: The Professional"]);
  assert.deepEqual(catalogCompletions("s", ["Spider-Man"]), []);
});
