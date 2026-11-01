import assert from "node:assert/strict";
import test from "node:test";

test("home artwork coalesces duplicates and bounds concurrent requests across rows", async () => {
  const original = globalThis.fetch;
  const pending = [];
  let calls = 0;
  globalThis.fetch = url => {
    calls++;
    return new Promise(resolve => pending.push(() => resolve(Response.json({ artwork: { imageUrl: `https://artworks.thetvdb.com${url}/image.jpg`, includesTitle: true, logoUrl: null, fallbackImageUrl: null } }))));
  };
  try {
    const { loadHomeArtwork } = await import("../app/home-artwork-client.ts?bounded");
    const first = loadHomeArtwork("movie", 1);
    assert.equal(loadHomeArtwork("movie", 1), first);
    const results = [first, ...[2, 3, 4, 5, 6].map(id => loadHomeArtwork("movie", id))];
    assert.equal(calls, 4);
    pending.shift()();
    assert.ok((await first).imageUrl.includes("tvdbId=1"));
    assert.equal(calls, 5);
    while (pending.length) { pending.shift()(); await new Promise(resolve => setImmediate(resolve)); }
    assert.equal((await Promise.all(results)).length, 6);
    assert.equal(calls, 6);
    assert.equal(loadHomeArtwork("movie", 1), first);
  } finally { globalThis.fetch = original; }
});

test("unavailable artwork resolves to a fallback and does not block later cards", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) throw new Error("Provider unavailable");
    return calls === 2 ? new Response("Unavailable", { status: 502 }) : Response.json({ artwork: null });
  };
  try {
    const { loadHomeArtwork } = await import("../app/home-artwork-client.ts?failure");
    assert.deepEqual(await Promise.all([1, 2, 3, 4, 5].map(id => loadHomeArtwork("series", id))), [null, null, null, null, null]);
  } finally { globalThis.fetch = original; }
});


test("visible artwork reserves slots and jumps ahead of queued prefetch without duplicating work", async () => {
  const original = globalThis.fetch;
  const calls = [], finish = [];
  globalThis.fetch = url => {
    calls.push(Number(new URL(url, "https://novi.test").searchParams.get("tvdbId")));
    return new Promise(resolve => finish.push(() => resolve(Response.json({ artwork: null }))));
  };
  try {
    const { loadHomeArtwork } = await import("../app/home-artwork-client.ts?priority");
    const results = [1, 2, 3, 4].map(id => loadHomeArtwork("movie", id, "prefetch"));
    assert.deepEqual(calls, [1, 2]);
    results.push(loadHomeArtwork("movie", 5));
    assert.deepEqual(calls, [1, 2, 5]);
    assert.equal(loadHomeArtwork("movie", 4), results[3]);
    assert.deepEqual(calls, [1, 2, 5, 4]);
    results.push(loadHomeArtwork("movie", 6));
    finish.shift()(); await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [1, 2, 5, 4, 6]);
    while (finish.length) { finish.shift()(); await new Promise(resolve => setImmediate(resolve)); }
    await Promise.all(results);
    assert.deepEqual(calls, [1, 2, 5, 4, 6, 3]);
  } finally { globalThis.fetch = original; }
});
