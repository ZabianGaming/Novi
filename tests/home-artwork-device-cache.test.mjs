import assert from "node:assert/strict";
import test from "node:test";

const day = 86400000, key = "novi-home-artwork-v1";
const art = name => ({ imageUrl: `https://artworks.thetvdb.com/${name}.jpg`, thumbnailUrl: null, includesTitle: true, logoUrl: null, fallbackImageUrl: null });
const tick = () => new Promise(resolve => setImmediate(resolve));
let revision = 0;
const reload = () => import(`../app/home-artwork-client.ts?device-${++revision}`);

async function device(run) {
  const originalFetch = globalThis.fetch, originalNow = Date.now;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  let now = 1900000000000;
  Date.now = () => now;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value) } });
  try { await run({ values, advance: ms => { now += ms; } }); }
  finally {
    globalThis.fetch = originalFetch; Date.now = originalNow;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage); else delete globalThis.localStorage;
  }
}

test("fresh artwork survives a page reload without a network lookup; stale artwork refreshes once and notifies cards", () => device(async ({ values, advance }) => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ artwork: art("original"), privateToken: "must-not-persist" }); };
  const first = await reload();
  assert.deepEqual(await first.loadHomeArtwork("series", 1), art("original"));
  assert.ok(!values.get(key).includes("privateToken"));
  advance(6 * day);
  const second = await reload();
  assert.deepEqual(await second.loadHomeArtwork("series", 1), art("original"));
  assert.equal(calls, 1);
  advance(2 * day);
  let finish;
  globalThis.fetch = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const third = await reload(), updates = [];
  const unsubscribe = third.subscribeHomeArtwork("series", 1, value => updates.push(value));
  const removedUpdates = [];
  third.subscribeHomeArtwork("series", 1, value => removedUpdates.push(value))();
  assert.deepEqual(await third.loadHomeArtwork("series", 1), art("original"));
  await third.loadHomeArtwork("series", 1);
  assert.equal(calls, 2);
  finish(Response.json({ artwork: art("updated") })); await tick();
  assert.deepEqual(updates, [art("updated")]);
  assert.deepEqual(removedUpdates, []);
  assert.deepEqual(await third.loadHomeArtwork("series", 1), art("updated"));
  unsubscribe();
}));

test("offline refresh keeps good artwork and backs off across reloads, but never serves it past the stale limit", () => device(async ({ advance }) => {
  globalThis.fetch = async () => Response.json({ artwork: art("good") });
  await (await reload()).loadHomeArtwork("movie", 2);
  advance(8 * day);
  let calls = 0;
  globalThis.fetch = () => { calls++; throw new Error("Offline"); };
  const stale = await reload();
  assert.deepEqual(await stale.loadHomeArtwork("movie", 2), art("good")); await tick();
  assert.deepEqual(await (await reload()).loadHomeArtwork("movie", 2), art("good"));
  assert.equal(calls, 1);
  advance(6 * 60000);
  await stale.loadHomeArtwork("movie", 2); await tick();
  assert.equal(calls, 2);
  advance(23 * day);
  assert.equal(await (await reload()).loadHomeArtwork("movie", 2), null);
}));

test("missing artwork is cached briefly rather than for seven days", () => device(async ({ advance }) => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ artwork: calls === 1 ? null : art("found") }); };
  assert.equal(await (await reload()).loadHomeArtwork("movie", 3), null);
  advance(2 * 3600000);
  assert.equal(await (await reload()).loadHomeArtwork("movie", 3), null);
  assert.equal(calls, 1);
  advance(5 * 3600000);
  assert.deepEqual(await (await reload()).loadHomeArtwork("movie", 3), art("found"));
  assert.equal(calls, 2);
}));

test("invalid responses back off for five minutes and never become a seven-day cache entry", () => device(async ({ advance }) => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json(calls === 1 ? { artwork: { imageUrl: "data:bad" } } : { artwork: art("recovered") }); };
  assert.equal(await (await reload()).loadHomeArtwork("series", 9), null);
  advance(4 * 60000);
  assert.equal(await (await reload()).loadHomeArtwork("series", 9), null);
  assert.equal(calls, 1);
  advance(2 * 60000);
  assert.deepEqual(await (await reload()).loadHomeArtwork("series", 9), art("recovered"));
  assert.equal(calls, 2);
}));

test("corrupt or unsafe cache data and blocked/full storage never prevent loading", () => device(async ({ values }) => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ artwork: art("safe") }); };
  values.set(key, "not JSON");
  assert.deepEqual(await (await reload()).loadHomeArtwork("series", 4), art("safe"));
  const entries = JSON.parse(values.get(key)); entries[0].value.imageUrl = "javascript:alert(1)";
  values.set(key, JSON.stringify(entries));
  assert.deepEqual(await (await reload()).loadHomeArtwork("series", 4), art("safe"));
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("Storage blocked"); } });
  const memory = await reload();
  await memory.loadHomeArtwork("series", 4); await memory.loadHomeArtwork("series", 4);
  assert.equal(calls, 3);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem() { throw new Error("Quota exceeded"); } } });
  assert.deepEqual(await (await reload()).loadHomeArtwork("series", 4), art("safe"));
}));

test("device cache is bounded by both entry count and serialized size", () => device(async ({ values }) => {
  let large = false;
  globalThis.fetch = async url => Response.json({ artwork: { ...art(large ? "x".repeat(1700) : encodeURIComponent(url)), logoUrl: large ? art("y".repeat(1700)).imageUrl : null, fallbackImageUrl: large ? art("z".repeat(1700)).imageUrl : null } });
  const client = await reload();
  for (let id = 1; id <= 260; id++) await client.loadHomeArtwork("movie", id);
  assert.equal(JSON.parse(values.get(key)).length, 256);
  assert.ok(!JSON.parse(values.get(key)).some(entry => entry.key === "movie:1"));
  large = true;
  for (let id = 300; id < 370; id++) await client.loadHomeArtwork("movie", id);
  assert.ok(values.get(key).length <= 250000);
}));


test("cached mobile thumbnails are readable immediately without waiting for visibility or network", () => device(async () => {
  const value = { ...art("wallpaper"), thumbnailUrl: "https://artworks.thetvdb.com/small.jpg" };
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ artwork: value }); };
  await (await reload()).loadHomeArtwork("movie", 88);
  const nextPage = await reload();
  assert.deepEqual(nextPage.readHomeArtwork("movie", 88), value);
  assert.equal(calls, 1);
}));

test("legacy cache stays visible while thumbnail references upgrade in the background", () => device(async ({ values }) => {
  const legacy = art("legacy"); delete legacy.thumbnailUrl;
  const now = Date.now();
  values.set(key, JSON.stringify([{key:"movie:89",value:legacy,freshUntil:now+7*day,staleUntil:now+30*day,retryAt:0,touchedAt:now}]));
  const value = { ...legacy, thumbnailUrl: "https://artworks.thetvdb.com/small.jpg" };
  let finish, calls = 0;
  globalThis.fetch = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const client = await reload();
  assert.deepEqual(client.readHomeArtwork("movie", 89), legacy);
  assert.deepEqual(await client.loadHomeArtwork("movie", 89), legacy);
  assert.equal(calls, 1);
  finish(Response.json({ artwork: value })); await tick();
  assert.deepEqual(client.readHomeArtwork("movie", 89), value);
}));
