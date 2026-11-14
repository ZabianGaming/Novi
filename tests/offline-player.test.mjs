import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { normalizeFilename, matchFile, progressRecord, choosePending, load, queueProgress, PROFILE_KEY, resumePosition } from "../public/offline-core.js";
import { syncOfflineProgress } from "../public/offline-sync.js";
import { validProgress } from "../modules/playback/progress-record.ts";

const episode = { tvdbId: 123, mediaType: "series", name: "The Pitt", seasonNumber: 1, episodeNumber: 2, episodeName: "8:00 A.M.", fileName: "The Pitt - S1E2 - 8_00 A.M.mp4" };
const older = "2026-10-11T12:00:00.000Z", newer = "2026-10-12T12:00:00.000Z";
test("filenames suggest episode identities, tolerate Safari duplicate names, and preserve ambiguity", () => {
  assert.equal(normalizeFilename("The Pitt - S1E2 - 8_00 A.M (1).mp4"), normalizeFilename(episode.fileName));
  assert.deepEqual(matchFile("The Pitt.S01E02.1080p.mp4", [episode]), [episode]);
  assert.deepEqual(matchFile("The Pitt.S01E03.mp4", [episode]), []);
  const movies = [{ tvdbId: 2, mediaType: "movie", name: "Dune", year: "1984" }, { tvdbId: 3, mediaType: "movie", name: "Dune", year: "2021" }];
  assert.equal(matchFile("Dune.mp4", movies).length, 2);
});
test("offline progress validates against the real server contract and resumes through a real title route", () => {
  const record = progressRecord(episode, 75, 3600, false, newer);
  assert.equal(record.key, "series:123:s1:e2");
  assert.ok(validProgress(record));
  assert.match(record.playbackHref, /^\/title\/series\/123\?/);
  assert.equal(progressRecord(episode, 4000, 3600, true, newer).positionSeconds, 3600);
  assert.equal(progressRecord(episode, 4000, 3600, true, newer).completed, true);
  assert.deepEqual(choosePending({ [record.key]: { ...record, watchedAt: older } }, [record]), []);
});
test("association-only entries cannot hide server resume or reset completed titles", () => {
  const known = progressRecord(episode, 75, 3600, false, older);
  assert.equal(resumePosition({ context: episode }, known), 75);
  assert.equal(resumePosition({ ...known, watchedAt: newer, positionSeconds: 80 }, known), 80);
  assert.equal(resumePosition(known, { ...known, watchedAt: newer, completed: true }), 0);
});
test("durable sync isolates accounts, preserves failed/new writes, and uses original timestamps", async () => {
  const savedFetch = globalThis.fetch, savedStorage = globalThis.localStorage;
  const values = new Map();
  globalThis.localStorage = { get length() { return values.size; }, key: (index) => [...values.keys()][index], getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  const pending = progressRecord(episode, 75, 3600, false, older);
  let currentUser = "alice", remote = [], fail = false, loginChange = false, writeDuringSync = false, wrongReadOwner = false;
  const writes = [];
  globalThis.fetch = async (url, options) => {
    if (url.endsWith("/auth/session")) return Response.json({ user: { id: currentUser, displayName: currentUser } });
    if (url.endsWith("/progress/bulk")) {
      const body = JSON.parse(options.body); writes.push(body);
      if (loginChange) return new Response("Account changed", { status: 409 });
      if (fail) return new Response("Unavailable", { status: 503 });
      if (writeDuringSync) queueProgress("alice", { ...pending, watchedAt: newer, positionSeconds: 85 });
      return Response.json({ saved: body.items.length });
    }
    return Response.json({ userId: wrongReadOwner ? "bob" : currentUser, items: remote });
  };
  try {
    queueProgress("alice", {...pending,positionSeconds:59.99});
    assert.deepEqual(load("alice", "pending"), {});
    queueProgress("alice", pending);
    currentUser = "bob"; await syncOfflineProgress("alice");
    assert.equal(writes.length, 0); assert.ok(load("alice", "pending")[pending.key]);
    currentUser = "alice"; wrongReadOwner = true;
    await assert.rejects(syncOfflineProgress("alice"), /Account changed/);
    assert.equal(writes.length, 0); assert.ok(load("alice", "pending")[pending.key]);
    wrongReadOwner = false; fail = true;
    await assert.rejects(syncOfflineProgress("alice"), /Sync failed/);
    assert.ok(load("alice", "pending")[pending.key]);
    assert.equal(writes[0].expectedUserId, "alice"); assert.equal(writes[0].items[0].watchedAt, older);
    fail = false; loginChange = true;
    await assert.rejects(syncOfflineProgress("alice")); assert.ok(load("alice", "pending")[pending.key]);
    loginChange = false; writeDuringSync = true; await syncOfflineProgress("alice");
    assert.equal(load("alice", "pending")[pending.key].watchedAt, newer);
    writeDuringSync = false; remote = [{ ...pending, watchedAt: newer, positionSeconds: 95 }];
    const before = writes.length; const idle = await syncOfflineProgress("alice");
    assert.equal(writes.length, before); assert.deepEqual(load("alice", "pending"), {});
    assert.equal(idle.pending,false);assert.equal(idle.history.userId,"alice");assert.equal(idle.history.items[0].positionSeconds,95);assert.ok(Number.isFinite(idle.history.readStartedAt));
    assert.equal(JSON.parse(values.get(PROFILE_KEY)).id, "alice");
  } finally { globalThis.fetch = savedFetch; globalThis.localStorage = savedStorage; }
});
test("service worker precaches only static shell and bypasses API/media/authenticated page caching", async () => {
  const handlers = {}, cached = [];
  vm.runInNewContext(readFileSync(new URL("../public/offline-sw.js", import.meta.url), "utf8"), {
    self: { location: { origin: "https://novi.test" }, addEventListener: (name, callback) => { handlers[name] = callback; }, skipWaiting: async () => {}, clients: { claim: async () => {} } }, URL,
    AbortController, setTimeout, clearTimeout,
    caches: { open: async () => ({ addAll: async (assets) => { cached.push(...assets); }, match: async () => "offline-shell" }) },
    fetch: async () => { throw new Error("Offline"); },
  });
  let installation; handlers.install({ waitUntil: (promise) => { installation = promise; } }); await installation;
  assert.ok(cached.includes("/offline.html")); assert.ok(cached.every((path) => /^\/offline[.-]/.test(path) || ["/viewing-history-core.js","/watch-time-core.js","/resume-core.js","/outbox-core.js"].includes(path)));
  for (const path of ["/api/v1/playback/progress", "/api/v1/downloads/id/file?ticket=secret", "https://other.test/video.mp4"]) {
    let intercepted = false;
    handlers.fetch({ request: { method: "GET", url: new URL(path, "https://novi.test").href }, respondWith: () => { intercepted = true; } });
    assert.equal(intercepted, false);
  }
  let result; handlers.fetch({ request: { method: "GET", url: "https://novi.test/", mode: "navigate" }, respondWith: (promise) => { result = promise; } });
  assert.equal(await result, "offline-shell");
});
