import assert from "node:assert/strict";
import test from "node:test";
import { CatalogSearchClient, searchKey } from "../app/catalog-search-client.ts";

const tick = () => new Promise(resolve => setImmediate(resolve));
const item = (tvdbId, mediaType = "movie") => ({ tvdbId, mediaType, name: `Title ${tvdbId}` });
async function start(t, fetcher) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let state;
  const client = new CatalogSearchClient(value => { state = value; }, fetcher);
  t.after(() => client.dispose());
  client.search("Dune", "all", "relevance");
  t.mock.timers.tick(300);
  await tick();
  return { client, state: () => state };
}

test("pages append once, deduplicate by media identity and stop at the end", async t => {
  const calls = [];
  const { client, state } = await start(t, async url => {
    calls.push(url);
    return Response.json(calls.length === 1 ? { data: [item(1)], nextOffset: 36 } : { data: [item(1), item(1, "series"), item(2)], nextOffset: null });
  });
  client.loadMore(); client.loadMore();
  await tick();
  assert.equal(calls.length, 2);
  assert.match(calls[1], /offset=36/);
  assert.deepEqual(state().items.map(i => `${i.mediaType}:${i.tvdbId}`), ["movie:1", "series:1", "movie:2"]);
  client.loadMore(); await tick();
  assert.equal(calls.length, 2);
});
test("pagination failures retain results, stop automatic retries and retry the same page", async t => {
  const calls = [];
  const { client, state } = await start(t, async url => {
    calls.push(url);
    if (calls.length === 2) return Response.json({ detail: "Provider is unavailable." }, { status: 502 });
    return Response.json({ data: [item(calls.length)], nextOffset: calls.length === 1 ? 36 : null });
  });
  client.loadMore(); await tick();
  assert.equal(state().items.length, 1);
  assert.equal(state().message, "Provider is unavailable.");
  client.loadMore(); await tick();
  assert.equal(calls.length, 2);
  client.retry(); await tick();
  assert.equal(calls[2], calls[1]);
  assert.deepEqual(state().items.map(i => i.tvdbId), [1, 3]);
});
test("query, scope and sort changes discard delayed pages and reset pagination", async t => {
  let resolveOld;
  const calls = [];
  const { client, state } = await start(t, url => {
    calls.push(url);
    if (calls.length === 2) return new Promise(resolve => { resolveOld = resolve; });
    return Promise.resolve(Response.json({ data: [item(calls.length)], nextOffset: 36 }));
  });
  client.loadMore();
  client.search("Alien", "series", "release-asc");
  assert.deepEqual(state().items, []);
  resolveOld(Response.json({ data: [item(99)], nextOffset: 72 }));
  await tick();
  assert.deepEqual(state().items, []);
  t.mock.timers.tick(300); await tick();
  assert.equal(state().request, searchKey("Alien", "series", "release-asc"));
  assert.match(calls[2], /type=series&sort=release-asc&offset=0/);
  assert.deepEqual(state().items.map(i => i.tvdbId), [3]);
});
test("short queries cancel debounce and disposed clients ignore late responses", async t => {
  let resolve;
  const { client, state } = await start(t, () => new Promise(done => { resolve = done; }));
  const before = state();
  client.dispose();
  resolve(Response.json({ data: [item(1)], nextOffset: null }));
  await tick();
  assert.equal(state(), before);
  client.search("a", "all", "relevance");
  t.mock.timers.tick(300); await tick();
  assert.equal(state().loading, false);
  assert.deepEqual(state().items, []);
});
