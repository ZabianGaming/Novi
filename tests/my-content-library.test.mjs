import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { isMyContentVideo, myContentItems, myContentRetentionKeys, myContentTitle, listMyContent, resolveCollections, loadMyContent } from "../modules/my-content/library.ts";
import * as httpProblem from "../modules/http/problem.ts";

const file = (id, name, mediaType = null) => ({ id, name, size: 10, mediaType, streamable: true });
const download = (overrides) => ({ kind: "web", id: 1, name: "x", hash: null, state: "completed", progress: 1, size: 10, ready: true, cached: true, airlocked: true, createdAt: "2026-11-01T00:00:00Z", files: [file(0, "Clip.mp4", "video/mp4")], ...overrides });

test("titles drop the extension and a trailing YouTube video ID", () => {
  assert.equal(myContentTitle("Old MacDonald Had A Farm Super Simple Songs lWhqORImND0.mp4"), "Old MacDonald Had A Farm Super Simple Songs");
  assert.equal(myContentTitle("Trip [dQw4w9WgXcQ].mkv"), "Trip");
  assert.equal(myContentTitle("Family_Vacation_2024.mp4"), "Family Vacation 2024");
  assert.equal(myContentTitle("video.mp4"), "video");
  assert.equal(myContentTitle(".mp4"), ".mp4");
  assert.equal(myContentTitle("Intro to Programming.mp4"), "Intro to Programming", "an ordinary 11-letter word is not an ID");
});

test("only video files count as My Content", () => {
  assert.equal(isMyContentVideo(file(0, "a.webm")), true);
  assert.equal(isMyContentVideo(file(0, "a.bin", "video/mp4")), true);
  for (const name of ["a.mp3", "a.zip", "a.jpg", "a.m4a"]) assert.equal(isMyContentVideo(file(0, name)), false, name);
  assert.equal(isMyContentVideo(file(0, "a.mp4", "audio/mp4")), false);
});

test("items list AirLocked, ready video files, newest first", () => {
  const items = myContentItems([
    download({ id: 1, createdAt: "2026-11-01T00:00:00Z" }),
    download({ id: 2, createdAt: "2026-11-05T00:00:00Z", files: [file(0, "B one.mp4"), file(1, "A two.mkv")] }),
    download({ id: 3, airlocked: false }),
    download({ id: 4, ready: false }),
    download({ id: 5, files: [file(0, "archive.zip")] }),
    download({ id: 6, files: [file(0, "song.mp3", "audio/mpeg")] }),
  ]);
  assert.deepEqual(items.map((item) => item.id), ["web:2:1", "web:2:0", "web:1:0"]);
  assert.deepEqual(items[0], { id: "web:2:1", webId: 2, fileId: 1, title: "A two", fileTitle: "A two", fileName: "A two.mkv", downloadName: "x", size: 10, addedAt: "2026-11-05T00:00:00Z", href: "/watch/web/2/1", imageUrl: null, durationSeconds: null });
});

test("cleanup keeps every listed file, not only the videos shown", () => {
  const keys = myContentRetentionKeys([
    download({ id: 1 }),
    download({ id: 3, airlocked: false }),
    download({ id: 4, ready: false, airlocked: false }),
    download({ id: 5, ready: false, files: [file(0, "a.mp4"), file(2, "notes.txt")] }),
    download({ id: 6, ready: false, airlocked: false, files: [] }),
  ]);
  assert.deepEqual(keys, ["1:0", "3:0", "4:0", "5:0", "5:2"], "not-ready, un-AirLocked and non-video files are kept; a still-downloading item has no files yet");
});

test("cleanup refuses a listing where a saved download arrived without its files", () => {
  assert.equal(myContentRetentionKeys([download({ id: 1 }), download({ id: 2, files: [] })]), null, "an AirLocked download without files");
  assert.equal(myContentRetentionKeys([download({ id: 1 }), download({ id: 2, airlocked: false, ready: true, files: [] })]), null, "a finished download without files");
});

test("the page-load cleanup keeps files that are briefly not ready", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "my-content-retention-key";
  const { resetVideoDurations } = await import("../modules/my-content/durations.ts");
  resetVideoDurations();
  try {
    const pruned = [];
    const store = { async read() { return new Map(); }, async write() {}, async prune(keep) { pruned.push(keep); return 0; } };
    const client = { listWebDownloads: async () => [download({ id: 1 }), download({ id: 2, ready: false })], getWebVideoDuration: async () => 60 };
    assert.equal((await listMyContent(client, store)).length, 1, "only the ready video is shown");
    assert.deepEqual(pruned, [["1:0", "2:0"]], "but the not-ready one is kept by the cleanup");
  } finally { resetVideoDurations(); if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

test("the listing is reused for 60 seconds", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "my-content-cache-key";
  const now = Date.now; let clock = 1_000_000; Date.now = () => clock;
  try {
    let reads = 0;
    const client = { listWebDownloads: async () => { reads++; return [download({})]; } };
    assert.equal((await listMyContent(client)).length, 1);
    clock += 59_000; await listMyContent(client); assert.equal(reads, 1);
    clock += 2_000; await listMyContent(client); assert.equal(reads, 2);
  } finally { Date.now = now; if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

const seen = {};
function route(user, list) {
  class TorBoxClientError extends Error { constructor(message, status, code) { super(message); this.status = status; this.code = code; } }
  const dependencies = {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/my-content/library": { loadMyContent: async (admin) => { seen.admin = admin; return { items: await list(), collections: [], collectionsAvailable: true }; }, loadMyContentProgress: async (userId) => { seen.progressUser = userId; return { progress: {}, progressAvailable: true }; } },
    "@/modules/accounts/roles": { isAdmin: (value) => value?.role === "admin" },
    "@/modules/torbox/client": { TorBoxClientError },
    "@/modules/http/problem": httpProblem,
  };
  const context = { exports: {}, Response, require: (name) => { assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/my-content/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { GET: context.exports.GET, TorBoxClientError };
}

test("the API requires sign-in and reports TorBox failures without detail leaks", async () => {
  assert.equal((await route(null, async () => []).GET()).status, 401);
  const ok = await route({ id: "u" }, async () => [{ id: "web:1:0" }]).GET();
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { items: [{ id: "web:1:0" }], collections: [], collectionsAvailable: true, progress: {}, progressAvailable: true });
  assert.equal(seen.progressUser, "u", "progress is the signed-in person's own");
  assert.equal(seen.admin, false);
  await route({ id: "a", role: "admin" }, async () => []).GET();
  assert.equal(seen.admin, true);
  const failing = route({ id: "u" }, null);
  const torbox = route({ id: "u" }, async () => { throw new failing.TorBoxClientError("TorBox rejected the configured API key.", 502, "torbox_auth_failed"); });
  assert.equal((await torbox.GET()).status, 502);
  const unknown = await route({ id: "u" }, async () => { throw new Error("secret detail"); }).GET();
  assert.equal(unknown.status, 502);
  assert.ok(!(await unknown.text()).includes("secret detail"));
});

test("bracketed words that are not video IDs stay in the title", () => {
  assert.equal(myContentTitle("Talk (Documentary).mp4"), "Talk (Documentary)");
  assert.equal(myContentTitle("Clip [Performance].mkv"), "Clip [Performance]");
  assert.equal(myContentTitle("Trip (dQw4w9WgXcQ).mp4"), "Trip");
});

const listed = (webId, title) => ({ id: `web:${webId}:0`, webId, fileId: 0, title, fileName: title + ".mp4", size: 1, addedAt: null, href: `/watch/web/${webId}/0` });
const collection = { id: "c1", name: "Party", description: "Fun", position: 0, updatedAt: "", items: [{ kind: "web", id: 2, fileId: 0, title: "Cake" }, { kind: "web", id: 9, fileId: 0 }, { kind: "web", id: 1, fileId: 0 }] };

test("collections keep their order, apply old per-collection titles until video names exist, and hide missing videos from viewers", () => {
  const items = [listed(1, "One"), listed(2, "Two")];
  const [viewer] = resolveCollections([collection], items, false);
  assert.deepEqual(viewer.items.map((item) => [item.id, item.title]), [["web:2:0", "Cake"], ["web:1:0", "One"]]);
  assert.deepEqual(viewer.missing, []);
  assert.equal(viewer.description, "Fun");
  const [admin] = resolveCollections([collection], items, true);
  assert.deepEqual(admin.missing, [{ id: "web:9:0", title: null, fileName: null, downloadName: null, lastSeenAt: null }]);
  assert.deepEqual(admin.refs, collection.items, "admins get the ordered entries for editing");
  assert.equal(viewer.refs, undefined);
  assert.equal(resolveCollections([{ ...collection, items: [] }], items, false).length, 1, "empty collections stay");
});

test("My Content still lists videos when collections are unavailable", async () => {
  const unavailable = Object.assign(new Error("x"), { code: "collection_storage_unavailable" });
  const loaded = await loadMyContent(false, { list: async () => [listed(1, "One")], collections: async () => { throw unavailable; } });
  assert.equal(loaded.collectionsAvailable, false);
  assert.deepEqual(loaded.collections, []);
  assert.equal(loaded.items.length, 1);
  await assert.rejects(loadMyContent(false, { list: async () => { throw new Error("torbox down"); }, collections: async () => [] }), /torbox down/);
  const ready = await loadMyContent(true, { list: async () => [listed(1, "One")], collections: async () => [collection] });
  assert.equal(ready.collectionsAvailable, true);
  assert.equal(ready.collections[0].missing.length, 2);
});

test("only a missing table asks for the migration; other outages are temporary", async () => {
  const outage = Object.assign(new Error("x"), { code: "collection_storage_unavailable", missingTable: false });
  const loaded = await loadMyContent(true, { list: async () => [], collections: async () => { throw outage; } });
  assert.equal(loaded.collectionsAvailable, false);
  assert.equal(loaded.collectionsNeedMigration, false);
  const missing = Object.assign(new Error("x"), { code: "collection_storage_unavailable", missingTable: true });
  assert.equal((await loadMyContent(true, { list: async () => [], collections: async () => { throw missing; } })).collectionsNeedMigration, true);
});

test("items carry a thumbnail but never the source link", () => {
  const items = myContentItems([download({ sourceUrl: "https://youtu.be/HF5vGPU4vUo" }), download({ id: 2, sourceUrl: null })]);
  assert.deepEqual(items.map((item) => item.imageUrl).sort(), ["https://i.ytimg.com/vi/HF5vGPU4vUo/hqdefault.jpg", null].sort());
  assert.doesNotMatch(JSON.stringify(items), /youtu\.be|sourceUrl|original_url/);
});

test("a collection-only import shows its YouTube thumbnail and only its chosen file", () => {
  const sample = download({ airlocked: false, sourceUrl: null });
  sample.files.push({ ...sample.files[0], id: 9 });
  const items = myContentItems([sample], new Map([[`${sample.id}:${sample.files[0].id}`, "HF5vGPU4vUo"]]));
  assert.equal(items.length, 1);
  assert.equal(items[0].imageUrl, "https://i.ytimg.com/vi/HF5vGPU4vUo/hqdefault.jpg");
});

const pictured = (webId, title, imageUrl) => ({ ...listed(webId, title), imageUrl });

test("collection posters and wallpapers fall back to each other and then to a video thumbnail", () => {
  const items = [pictured(1, "One", null), pictured(2, "Two", "https://i.ytimg.com/vi/two/hqdefault.jpg")];
  const refs = [{ kind: "web", id: 1, fileId: 0 }, { kind: "web", id: 2, fileId: 0 }];
  const base = { id: "c1", name: "Party", description: "", position: 0, updatedAt: "", items: refs };
  const [posterOnly] = resolveCollections([base], items, true, new Map([["c1", { poster: "/p" }]]));
  assert.equal(posterOnly.posterUrl, "/p");
  assert.equal(posterOnly.wallpaperUrl, "/p");
  assert.deepEqual(posterOnly.artwork, { poster: true, wallpaper: false });
  const [both] = resolveCollections([base], items, false, new Map([["c1", { poster: "/p", wallpaper: "/w" }]]));
  assert.equal(both.wallpaperUrl, "/w");
  assert.equal(both.artwork, undefined, "viewers don't get the upload flags");
  const [none] = resolveCollections([base], items, false);
  assert.equal(none.posterUrl, "https://i.ytimg.com/vi/two/hqdefault.jpg", "first video that has a thumbnail");
  assert.equal(none.wallpaperUrl, "https://i.ytimg.com/vi/two/hqdefault.jpg");
  const [empty] = resolveCollections([{ ...base, items: [] }], items, true);
  assert.equal(empty.posterUrl, null);
  assert.equal(empty.wallpaperUrl, null);
});

test("an artwork outage keeps collections and reports a missing migration", async () => {
  const missing = Object.assign(new Error("x"), { code: "collection_storage_unavailable", missingTable: true });
  const loaded = await loadMyContent(true, { list: async () => [pictured(1, "One", "https://i.ytimg.com/vi/one/hqdefault.jpg")], collections: async () => [collection], artwork: async () => { throw missing; }, sign: async () => "/never" });
  assert.equal(loaded.collectionsAvailable, true);
  assert.equal(loaded.artworkNeedsMigration, true);
  assert.equal(loaded.collections[0].posterUrl, "https://i.ytimg.com/vi/one/hqdefault.jpg");
  const signed = await loadMyContent(false, { list: async () => [], collections: async () => [collection], artwork: async () => new Map([["c1", { wallpaper: 7 }]]), sign: async (id, kind, version) => `/${id}/${kind}/${version}` });
  assert.equal(signed.artworkNeedsMigration, false);
  assert.equal(signed.collections[0].wallpaperUrl, "/c1/wallpaper/7");
  assert.equal(signed.collections[0].posterUrl, "/c1/wallpaper/7");
});

test("the listing carries each video's runtime from TorBox, looked up once", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "my-content-duration-key";
  const now = Date.now; let clock = 5_000_000; Date.now = () => clock;
  try {
    const lookups = [];
    const client = {
      listWebDownloads: async () => [download({ id: 31 }), download({ id: 32 })],
      getWebVideoDuration: async (webId, fileId) => { lookups.push(`${webId}:${fileId}`); return webId === 31 ? 4831 : null; },
    };
    const items = await listMyContent(client, null);
    assert.deepEqual(items.map((item) => [item.webId, item.durationSeconds]).sort(), [[31, 4831], [32, null]]);
    clock += 6_000; // a list with an unknown runtime is kept only briefly
    await listMyContent(client, null);
    assert.deepEqual(lookups.sort(), ["31:0", "32:0"], "known runtimes and recent misses are not looked up again");
  } finally { Date.now = now; if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});

test("video names: a rename shows everywhere, missing videos keep their names, and TorBox names are recorded", async () => {
  const records = new Map([
    ["1:0", { key: "1:0", displayName: "First birthday", fileName: "One.mp4", downloadName: "One", lastSeenAt: new Date().toISOString() }],
    ["9:0", { key: "9:0", displayName: null, fileName: "Gone_clip.mp4", downloadName: "Gone pack", lastSeenAt: "2026-10-01T00:00:00Z" }],
  ]);
  const written = [];
  const store = { list: async () => records, record: async (rows) => { written.push(...rows); } };
  const items = [{ ...listed(1, "One"), fileTitle: "One", downloadName: "One" }, { ...listed(2, "Two"), fileTitle: "Two", downloadName: "Two pack" }];
  const loaded = await loadMyContent(true, { list: async () => items, collections: async () => [collection], videos: async () => store });
  assert.equal(loaded.namesAvailable, true);
  assert.deepEqual(loaded.items.map((item) => item.title), ["First birthday", "Two"], "a rename replaces the file's name");
  assert.deepEqual(loaded.collections[0].items.map((item) => item.title), ["Two", "First birthday"], "old per-collection titles no longer apply once names exist");
  assert.deepEqual(loaded.collections[0].missing, [{ id: "web:9:0", title: "Gone clip", fileName: "Gone_clip.mp4", downloadName: "Gone pack", lastSeenAt: "2026-10-01T00:00:00Z" }]);
  assert.deepEqual(written, [{ key: "2:0", fileName: "Two.mp4", downloadName: "Two pack" }], "only new or changed videos are written");
  const failing = { list: async () => records, record: async () => { throw new Error("write failed"); } };
  assert.equal((await loadMyContent(false, { list: async () => items, collections: async () => [], videos: async () => failing })).items.length, 2, "a failed write never blocks the page");
  const missingTable = Object.assign(new Error("x"), { code: "collection_storage_unavailable", missingTable: true });
  const before = await loadMyContent(true, { list: async () => items, collections: async () => [collection], videos: async () => ({ list: async () => { throw missingTable; }, record: async () => {} }) });
  assert.equal(before.namesAvailable, false);
  assert.equal(before.namesNeedMigration, true);
  assert.equal(before.collections[0].items[0].title, "Cake", "before the migration the old per-collection title still shows");
});

test("videos to record: new, renamed in TorBox, or not seen for a day", async () => {
  const { videosToRecord, parseVideoName, videoKey } = await import("../modules/my-content/videos.ts");
  const now = Date.parse("2026-11-15T12:00:00Z");
  const records = new Map([
    ["1:0", { key: "1:0", displayName: null, fileName: "a.mp4", downloadName: "A", lastSeenAt: "2026-11-15T00:00:00Z" }],
    ["2:0", { key: "2:0", displayName: null, fileName: "b.mp4", downloadName: "B", lastSeenAt: "2026-11-14T11:00:00Z" }],
    ["3:0", { key: "3:0", displayName: "Named", fileName: "old.mp4", downloadName: "C", lastSeenAt: "2026-11-15T00:00:00Z" }],
  ]);
  const seen = [{ key: "1:0", fileName: "a.mp4", downloadName: "A" }, { key: "2:0", fileName: "b.mp4", downloadName: "B" }, { key: "3:0", fileName: "new.mp4", downloadName: "C" }, { key: "4:0", fileName: "d.mp4", downloadName: "D" }];
  assert.deepEqual(videosToRecord(seen, records, now).map((video) => video.key), ["2:0", "3:0", "4:0"]);
  assert.equal(parseVideoName({ name: "  Birthday   party " }), "Birthday party");
  assert.equal(parseVideoName({ name: "   " }), null, "blank goes back to the file name");
  assert.equal(parseVideoName({ name: null }), null);
  assert.throws(() => parseVideoName({ name: "x".repeat(201) }), /200 characters/);
  assert.throws(() => parseVideoName({}), /new name/);
  assert.equal(videoKey("web:12:0"), "12:0");
  for (const bad of ["web:0:1", "12:0", "web:12", "web:1:2:3"]) assert.equal(videoKey(bad), null, bad);
});
