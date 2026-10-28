import assert from "node:assert/strict";
import test from "node:test";
import { searchPage } from "../modules/discovery/search-page.ts";

const item = (id, year = null, releaseDate = null) => ({ tvdbId: id, mediaType: "movie", name: `Title ${id}`, year, releaseDate });
test("release sorting uses full dates and year fallback, keeping unknown dates last in either direction", () => {
  const pool = [item(1), item(2, "2020", "2020-12-01"), item(3, "1999"), item(4, "2020", "2020-02-01"), item(5, "unknown", "invalid")];
  assert.deepEqual(searchPage(pool, "release-asc").data.map(i => i.tvdbId), [3, 4, 2, 1, 5]);
  assert.deepEqual(searchPage(pool, "release-desc").data.map(i => i.tvdbId), [2, 4, 3, 1, 5]);
  assert.deepEqual(searchPage(pool, "relevance").data, pool);
  assert.equal(pool[0].tvdbId, 1);
});
test("sorting happens before pagination, with stable ties and an explicit end", () => {
  const pool = Array.from({ length: 80 }, (_, id) => item(id, String(1900 + id)));
  const pages = [0, 36, 72].map(offset => searchPage(pool, "release-desc", offset));
  assert.deepEqual(pages.map(p => p.nextOffset), [36, 72, null]);
  assert.deepEqual(pages.flatMap(p => p.data.map(i => i.tvdbId)), pool.map(i => i.tvdbId).reverse());
  assert.deepEqual(searchPage([item(2, "2000"), item(1, "2000")], "release-asc").data.map(i => i.tvdbId), [2, 1]);
  assert.deepEqual(searchPage([], "release-asc"), { data: [], nextOffset: null });
});
