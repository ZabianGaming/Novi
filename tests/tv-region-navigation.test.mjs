import assert from "node:assert/strict";
import test from "node:test";
import { nextRegionTarget } from "../app/tv/region-navigation.ts";

const items = [
  ...["home", "shows", "movies"].map(target => ({ target, region: "navigation", key: target })),
  ...["a", "b", "c", "d"].map(target => ({ target, region: "continue", key: target })),
  ...["x", "y"].map(target => ({ target, region: "watchlist", key: target })),
];
test("named rows have deterministic horizontal neighbors and never wrap", () => {
  const memory = new Map();
  assert.equal(nextRegionTarget("a", items, memory, "ArrowLeft"), null);
  assert.equal(nextRegionTarget("d", items, memory, "ArrowRight"), null);
  assert.equal(nextRegionTarget("b", items, memory, "ArrowRight"), "c");
  assert.equal(nextRegionTarget("c", items, memory, "ArrowLeft"), "b");
});
test("vertical navigation remembers each region independently and tolerates removed titles", () => {
  const memory = new Map();
  assert.equal(nextRegionTarget("movies", items, memory, "ArrowDown"), "a");
  assert.equal(nextRegionTarget("c", items, memory, "ArrowDown"), "x");
  assert.equal(nextRegionTarget("y", items, memory, "ArrowUp"), "c");
  assert.equal(nextRegionTarget("c", items, memory, "ArrowUp"), "movies");
  assert.equal(nextRegionTarget("c", items, memory, "ArrowDown"), "y");
  const removed = items.filter(item => item.target !== "c");
  assert.equal(nextRegionTarget("y", removed, memory, "ArrowUp"), "d");
});
test("unconverted forms, grids and scoped overlays retain spatial fallback", () => {
  assert.equal(nextRegionTarget("search-input", items, new Map(), "ArrowDown"), undefined);
  assert.equal(nextRegionTarget("y", items, new Map(), "ArrowDown"), undefined);
  assert.equal(nextRegionTarget("home", [], new Map(), "ArrowRight"), undefined);
  const mixed = [...items.slice(0,3), {target:"input",region:null,key:"input"}, ...items.slice(3)];
  assert.equal(nextRegionTarget("movies", mixed, new Map(), "ArrowDown"), undefined);
  assert.equal(nextRegionTarget("a", mixed, new Map(), "ArrowUp"), undefined);
});
