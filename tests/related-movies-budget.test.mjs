import assert from "node:assert/strict";
import { test } from "node:test";
import { relatedMovies, COLLECTION_PAGE_SIZE } from "../modules/discovery/movie-related.ts";

// Cloudflare's free plan allows 50 external subrequests per request, so related
// movies must stay well inside that and avoid TVDB calls a card does not need.
const previousKey = process.env.TVDB_API_KEY;
process.env.TVDB_API_KEY = "related-budget-test-key";
const { TvdbClient } = await import("../modules/tvdb/client.ts");
test.after(() => { if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey; });

function tvdb(records) {
  const calls = [];
  const client = new TvdbClient(async (input) => {
    const url = String(input); calls.push(url.replace("https://api4.thetvdb.com/v4/", ""));
    if (url.endsWith("/login")) return Response.json({ data: { token: "token" } });
    if (url.includes("/search?")) return Response.json({ data: records });
    if (url.includes("/translations/eng")) return Response.json({ data: { name: "English Name", overview: "English overview" } });
    return Response.json({ data: { id: 1, name: "Unexpected" } });
  });
  return { client, calls: () => calls.filter((call) => !call.endsWith("login")) };
}

test("a TMDB match resolves from the search result without loading the full title", async () => {
  const { client, calls } = tvdb([{ type: "movie", tvdb_id: "501", name: "Heat", year: "1995", primary_language: "eng", image_url: "https://artworks.thetvdb.com/a.jpg" }]);
  const movie = await client.movieByImdbId("tt0113277");
  assert.equal(movie.tvdbId, 501); assert.equal(movie.name, "Heat"); assert.equal(movie.mediaType, "movie");
  assert.equal(calls().length, 1, `only the search request: ${calls().join(", ")}`);
});

test("only a non-English match adds a translation request", async () => {
  const { client, calls } = tvdb([{ type: "movie", tvdb_id: "502", name: "Le Samouraï", year: "1967", primary_language: "fra" }]);
  const movie = await client.movieByImdbId("tt0062229");
  assert.equal(movie.name, "English Name");
  assert.equal(calls().length, 2, calls().join(", "));
});

const movie = (tvdbId, year) => ({ tvdbId, mediaType: "movie", name: `Movie ${tvdbId}`, year, releaseDate: null, slug: null, imageUrl: null, overview: null, score: 0, tmdbId: null, imdbId: null, genres: [], seasons: [], runtime: null, status: null });
const title = movie(1, "2001");
function provider(count) {
  const loaded = [];
  return { loaded, value: {
    movieCollections: async () => [{ id: 108, name: "Fast & Furious", isOfficial: true }],
    movieCollectionIds: async () => Array.from({ length: count }, (_, index) => index + 1),
    getTitle: async (_type, id) => { loaded.push(id); return movie(id, String(2000 + id)); },
    browseGenres: async () => [movie(2, "2002"), movie(90, "2010")],
  } };
}

test("collection movies load one page at a time with the next offset", async () => {
  const { loaded, value } = provider(40);
  const first = await relatedMovies(title, value, [], undefined, { part: "collection" });
  assert.equal(first.collection.length, COLLECTION_PAGE_SIZE);
  assert.equal(loaded.length, COLLECTION_PAGE_SIZE);
  assert.equal(first.collectionNextOffset, COLLECTION_PAGE_SIZE);
  assert.equal(first.collectionTotal, 39);
  const last = await relatedMovies(title, value, [], undefined, { part: "collection", collectionOffset: 32 });
  assert.deepEqual(last.collection.map((item) => item.tvdbId), [34, 35, 36, 37, 38, 39, 40]);
  assert.equal(last.collectionNextOffset, null);
});

test("the collection part skips recommendations and the recommendations part skips collection titles", async () => {
  let recommended = 0;
  const collection = provider(10);
  const collectionRows = await relatedMovies(title, collection.value, ["action"], async () => { recommended++; return []; }, { part: "collection" });
  assert.equal(recommended, 0); assert.deepEqual(collectionRows.recommendations, []);
  const recs = provider(10);
  const recommendationRows = await relatedMovies(title, recs.value, ["action"], undefined, { part: "recommendations" });
  assert.equal(recs.loaded.length, 0, "no collection titles are loaded for recommendations");
  assert.deepEqual(recommendationRows.collection, []);
  assert.deepEqual(recommendationRows.recommendations.map((item) => item.tvdbId), [90], "collection members are still excluded");
});
