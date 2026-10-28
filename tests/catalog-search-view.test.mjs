import assert from "node:assert/strict";
import test from "node:test";
import { catalogCompletions } from "../app/catalog-search-view.ts";

test("mobile completions use actual matching names, deduplicate spellings and cap the list", () => {
  assert.deepEqual(catalogCompletions("spider", ["Spider", "Spider-Man", "spider man", "Dune", "Spider-Verse", "Spider Noir", "Spider Woman", "Spider Extra"]), ["spider", "Spider-Man", "Spider-Verse", "Spider Noir", "Spider Woman"]);
  assert.deepEqual(catalogCompletions("leon", ["Léon", "Leon: The Professional", "Alien"]), ["leon", "Leon: The Professional"]);
  assert.deepEqual(catalogCompletions("s", ["Spider-Man"]), []);
});
