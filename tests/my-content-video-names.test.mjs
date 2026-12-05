import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import * as httpProblem from "../modules/http/problem.ts";
import { changedItems, itemRef, parseItemChanges, CollectionConflictError, CollectionInputError, CollectionStorageError } from "../modules/my-content/collections.ts";
import { parseVideoName, videoKey, VideoNameInputError } from "../modules/my-content/videos.ts";

const ref = (id, fileId = 0, extra = {}) => ({ kind: "web", id, fileId, ...extra });

test("adding to a collection appends new videos once, and removing keeps the rest in order", () => {
  const items = [ref(1), ref(2, 0, { title: "Old" }), ref(3)];
  assert.deepEqual(changedItems(items, [ref(4), ref(2), ref(4)], []), [ref(1), ref(2, 0, { title: "Old" }), ref(3), ref(4)], "duplicates are skipped");
  assert.deepEqual(changedItems(items, [], [ref(2)]), [ref(1), ref(3)]);
  assert.deepEqual(changedItems(items, [ref(5)], [ref(1)]), [ref(2, 0, { title: "Old" }), ref(3), ref(5)]);
  assert.throws(() => changedItems(Array.from({ length: 500 }, (_, index) => ref(index + 1)), [ref(9999)], []), /up to 500/);
  assert.deepEqual(parseItemChanges({ add: ["web:12:0"] }), { add: [ref(12)], remove: [] });
  for (const bad of [null, [], {}, { add: [] }, { add: ["12:0"] }, { remove: "web:1:0" }, { add: ["web:0:0"] }]) assert.throws(() => parseItemChanges(bad), CollectionInputError, JSON.stringify(bad));
  assert.deepEqual(itemRef("web:7:3"), ref(7, 3));
  assert.equal(itemRef("web:7"), null);
});

const admin = { id: "admin-1", role: "admin" }, viewer = { id: "viewer-1", role: "member" };
const ID = "6f0c2b1e-9a4d-4c3b-8e2f-1a2b3c4d5e6f";

function load(path, dependencies) {
  const context = { exports: {}, Response, Request, URL, require: (name) => { assert.ok(name in dependencies, `Unexpected dependency ${name}`); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return context.exports;
}

function routes(user, overrides = {}) {
  const calls = [];
  const collections = {
    parseItemChanges, itemRef, CollectionConflictError, CollectionInputError, CollectionStorageError,
    changeCollectionItems: async (...args) => { calls.push(["change", ...args]); return overrides.change ? overrides.change(...args) : { id: ID }; },
    removeFromAllCollections: async (...args) => { calls.push(["removeAll", ...args]); return overrides.removeAll ? overrides.removeAll(...args) : 2; },
  };
  const videos = {
    parseVideoName, videoKey, VideoNameInputError,
    supabaseVideoStore: { rename: async (...args) => { calls.push(["rename", ...args]); if (overrides.rename) return overrides.rename(...args); } },
  };
  const dependencies = {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/accounts/roles": { isAdmin: (value) => value?.role === "admin" || value?.role === "owner" },
    "@/modules/my-content/collections": collections,
    "@/modules/my-content/videos": videos,
    "@/modules/http/problem": httpProblem,
  };
  const request = (method, body) => new Request("https://novi.test/x", { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const items = load("../app/api/v1/my-content/collections/[id]/items/route.ts", dependencies);
  const video = load("../app/api/v1/my-content/videos/[id]/route.ts", dependencies);
  const everywhere = load("../app/api/v1/my-content/videos/[id]/collections/route.ts", dependencies);
  return {
    calls,
    change: (body, id = ID) => items.POST(request("POST", body), { params: Promise.resolve({ id }) }),
    rename: (body, id = "web:12:0") => video.PATCH(request("PATCH", body), { params: Promise.resolve({ id }) }),
    removeAll: (id = "web:12:0") => everywhere.DELETE(request("DELETE"), { params: Promise.resolve({ id }) }),
  };
}

test("only administrators add, remove or rename videos", async () => {
  for (const user of [viewer, null]) {
    const api = routes(user);
    for (const response of [await api.change({ add: ["web:1:0"] }), await api.rename({ name: "x" }), await api.removeAll()]) assert.equal(response.status, user ? 403 : 401);
    assert.deepEqual(api.calls, []);
  }
});

test("administrators add videos to a collection and invalid input never reaches storage", async () => {
  const api = routes(admin);
  assert.equal((await api.change({ add: ["web:12:0", "web:13:1"] })).status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(api.calls)), [["change", ID, [ref(12), ref(13, 1)], []]]);
  assert.equal((await api.change({ add: ["bogus"] })).status, 400);
  assert.equal((await api.change("not json")).status, 400);
  assert.equal((await api.change({ add: ["web:1:0"] }, "not-a-uuid")).status, 404);
  assert.equal(api.calls.length, 1);
  assert.equal((await routes(admin, { change: async () => null }).change({ add: ["web:1:0"] })).status, 404, "a deleted collection");
  const outage = await routes(admin, { change: async () => { throw new CollectionStorageError(true); } }).change({ add: ["web:1:0"] });
  assert.equal(outage.status, 503);
});

test("renames are saved everywhere, blank goes back to the file name, and the migration is reported", async () => {
  const api = routes(admin);
  const saved = await api.rename({ name: "  Birthday party " });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { id: "web:12:0", name: "Birthday party" });
  assert.equal((await api.rename({ name: "" })).status, 200);
  assert.deepEqual(api.calls, [["rename", "12:0", "Birthday party"], ["rename", "12:0", null]]);
  assert.equal((await api.rename({ name: "x".repeat(201) })).status, 400);
  assert.equal((await api.rename("{")).status, 400);
  assert.equal((await api.rename({ name: "x".repeat(2100) })).status, 413);
  assert.equal((await api.rename({ name: "x" }, "web:12")).status, 404);
  assert.equal((await api.rename({ name: "x" }, encodeURIComponent("web:12:0"))).status, 200, "an encoded ID works too");
  const missing = await routes(admin, { rename: async () => { throw new CollectionStorageError(true); } }).rename({ name: "x" });
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).detail, /video names migration/);
});

test("a missing video can be taken out of every collection", async () => {
  const api = routes(admin);
  const response = await api.removeAll("web:9:0");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { collectionsChanged: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(api.calls)), [["removeAll", ref(9)]]);
  assert.equal((await api.removeAll("nope")).status, 404);
});

test("the web player shows a video's rename", () => {
  const source = readFileSync(new URL("../modules/playback/watch-props.ts", import.meta.url), "utf8");
  assert.match(source, /const title = \(await videoDisplayName\(webId, fileId\)\) \?\? myContentTitle\(file\.name\);/);
});

test("the video names migration copies old titles once, strips them from collections and keeps names collections still need", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  for (const name of ["202611140001_custom_collections", "202611140003_custom_video_durations", "202611150001_custom_watch_progress"]) {
    await pg.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8"));
  }
  const collection = (server, name, position, items) => pg.query("insert into public.novi_custom_collections (server_id, name, position, items) values ($1, $2, $3, $4::jsonb)", [server, name, position, JSON.stringify(items)]);
  await collection("family-preview", "First", 0, [ref(1, 0, { title: "Cake" }), ref(2)]);
  await collection("family-preview", "Second", 1, [ref(1, 0, { title: "Other" }), ref(3, 0, { title: "Gone" })]);
  await collection("family-production", "Prod", 0, [ref(1, 0, { title: "Prod title" })]);
  const sql = await readFile(new URL("../supabase/migrations/202611150002_custom_videos.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_custom_videos)|drop |create or replace function (?!public\.novi_prune_custom_video_durations))/i, "touches nothing else");
  await pg.exec(sql);
  await pg.exec(sql); // re-running is harmless
  assert.deepEqual((await pg.query("select server_id, video_key, display_name from public.novi_custom_videos order by 1, 2")).rows, [
    { server_id: "family-preview", video_key: "1:0", display_name: "Cake" },
    { server_id: "family-preview", video_key: "3:0", display_name: "Gone" },
    { server_id: "family-production", video_key: "1:0", display_name: "Prod title" },
  ], "the first collection's title wins; servers stay separate");
  const items = (await pg.query("select items from public.novi_custom_collections where name = 'First'")).rows[0].items;
  assert.deepEqual(items, [ref(1), ref(2)], "titles are removed from collection items, order kept");
  await assert.rejects(pg.query("insert into public.novi_custom_videos (server_id, video_key) values ('family-preview', 'web:1:0')"));
  await assert.rejects(pg.query("insert into public.novi_custom_videos (server_id, video_key, display_name) values ('family-preview', '5:0', '  ')"));
  await pg.query("insert into public.novi_custom_videos (server_id, video_key, file_name) values ('family-preview', '4:0', 'gone-and-unlisted.mp4')");
  const removed = (await pg.query("select public.novi_prune_custom_video_durations('family-preview', array['1:0', '2:0']) as removed")).rows[0].removed;
  assert.equal(removed, 1, "only the name row no collection lists");
  assert.deepEqual((await pg.query("select video_key from public.novi_custom_videos where server_id = 'family-preview' order by 1")).rows.map((row) => row.video_key), ["1:0", "3:0"], "a missing video a collection still lists keeps its name");
  const grants = await pg.query("select grantee from information_schema.role_table_grants where table_name = 'novi_custom_videos' and grantee in ('anon','authenticated')");
  assert.equal(grants.rows.length, 0);
  await pg.close();
});

test("a collection changed at the same moment asks the administrator to retry", async () => {
  const conflict = () => { throw new CollectionConflictError(); };
  const api = routes(admin, { change: conflict, removeAll: conflict });
  for (const response of [await api.change({ add: ["web:1:0"] }), await api.removeAll()]) {
    assert.equal(response.status, 409);
    assert.match((await response.json()).type, /\/collection_conflict$/);
  }
});
