import assert from "node:assert/strict";
import test from "node:test";
import { mobileCatalogItems } from "../app/mobile-catalog-data.ts";
import { recentSearches } from "../app/search-history.ts";

test("mobile browse keeps provider popularity order, deduplicates and sorts real release dates", () => {
  const older = { tvdbId: 1, name: "Zebra", year: "2020", releaseDate: "2020-01-01" };
  const newer = { tvdbId: 2, name: "Apple", year: "2026", releaseDate: "2026-02-01" };
  assert.deepEqual(mobileCatalogItems([older, newer], [newer], "all").map((item) => item.tvdbId), [1,2]);
  assert.deepEqual(mobileCatalogItems([older, newer], [newer, older], "recent").map((item) => item.tvdbId), [2,1]);
  assert.deepEqual(mobileCatalogItems([older, newer], [], "popular").map((item) => item.tvdbId), [1,2]);
  assert.deepEqual(mobileCatalogItems([older, newer], [], "az").map((item) => item.tvdbId), [2,1]);
});
test("recent searches are bounded, deduplicate case-insensitively and reject malformed storage", () => {
  assert.deepEqual(recentSearches(["Dune","Moana"], " dune "), ["dune","Moana"]);
  assert.deepEqual(recentSearches({ invalid: true }), []);
  assert.deepEqual(recentSearches([null, "x", "a".repeat(121), "Valid"]), ["Valid"]);
  assert.equal(recentSearches(Array.from({length:20},(_,i)=>`Title ${i}`), "New title").length, 8);
});
