import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseImportInput, readImportInput } from "../modules/my-content/import-input.ts";
import { runImportBatch } from "../modules/my-content/import-runner.ts";
import { CollectionConflictError } from "../modules/my-content/collections.ts";
import { TorBoxClientError } from "../modules/torbox/client.ts";
import { freshPGlite } from "./fixtures/pglite.mjs";

const batchId = "11111111-1111-4111-8111-111111111111";
const collectionId = "22222222-2222-4222-8222-222222222222";
const otherCollectionId = "33333333-3333-4333-8333-333333333333";
const admin = "44444444-4444-4444-8444-444444444444";
const videoId = "YE7VzlLtp-4";
const otherVideoId = "HF5vGPU4vUo";
const scope = "a".repeat(64);
const url = id => `https://www.youtube.com/watch?v=${id}`;

test("import input canonicalizes and deduplicates destinations and validates before persistence", async () => {
  const input = { id: batchId, links: [url(videoId), `https://youtu.be/${videoId}?t=5`, url(otherVideoId)], collectionIds: [collectionId, collectionId], saveToAirLock: false };
  assert.deepEqual(parseImportInput(input), { id: batchId, videoIds: [videoId, otherVideoId], collectionIds: [collectionId], saveToAirLock: false });
  assert.throws(() => parseImportInput({ ...input, collectionIds: [] }), /choose or create a collection/i);
  assert.equal(parseImportInput({ ...input, collectionIds: [], newCollectionName: "  Favorites  " }).newCollectionName, "Favorites");
  assert.throws(() => parseImportInput({ ...input, newCollectionName: "  " }), /collection name/);
  assert.throws(() => parseImportInput({ ...input, links: [url(videoId), "https://youtube.com/playlist?list=one"] }), /link 2/i);
  assert.throws(() => parseImportInput({ ...input, links: Array.from({ length: 11 }, (_, index) => url(String(index).padStart(11, "0"))) }), /10 unique/);
  const large = new Request("https://novi.test", { method: "POST", headers: { "content-type": "application/json" }, body: " ".repeat(33_000) });
  await assert.rejects(readImportInput(large), { status: 413 });
});

test("an inline collection is created once with the batch and only current members qualify for playback", async t => {
  const db = freshPGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  for (const name of ["202611140001_custom_collections.sql", "202612050001_my_content_imports.sql", "202612050002_my_content_import_collections.sql", "202612050002_my_content_import_collections.sql", "202612150001_my_content_import_dismissal.sql", "202612150001_my_content_import_dismissal.sql"]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
  }
  await db.query("insert into novi_custom_collections(id,server_id,name) values ($1,'preview-test','Preview'),($2,'production-test','Production')", [collectionId, otherCollectionId]);
  await db.exec("set role service_role");
  const start = async (targets, name = "New collection") => (await db.query(
    "select novi_start_content_import_with_collection('preview-test',$1,$2,$3,$4,$5,false,$6) as status", [batchId, admin, scope, [videoId], targets, name],
  )).rows[0].status;
  assert.equal(await start([otherCollectionId]), "collection_not_found");
  assert.equal((await db.query("select count(*)::int n from novi_custom_collections")).rows[0].n, 2, "the orphan draft rolls back");
  assert.equal(await start([collectionId]), "created");
  assert.equal(await start([collectionId]), "existing");
  assert.equal(await start([collectionId], "Changed"), "conflict");
  const stored = (await db.query("select new_collection_id,collection_ids from novi_content_import_batches where id=$1", [batchId])).rows[0];
  assert.deepEqual(stored.collection_ids, [collectionId, stored.new_collection_id]);
  assert.equal((await db.query("select count(*)::int n from novi_custom_collections where name='New collection'")).rows[0].n, 1);

  await db.query("update novi_content_import_items set web_id=12, file_id=0 where batch_id=$1", [batchId]);
  const eligible = async (server = "preview-test", provider = scope) => (await db.query("select * from novi_imported_collection_videos($1,$2,12,0)", [server, provider])).rows;
  assert.deepEqual(await eligible(), [], "an imported file requires current collection membership");
  const refs = JSON.stringify([{ kind: "web", id: 12, fileId: 0 }, { kind: "web", id: 12, fileId: 1 }]);
  await db.query("update novi_custom_collections set items=$1::jsonb where id in ($2,$3)", [refs, stored.new_collection_id, otherCollectionId]);
  assert.deepEqual(await eligible(), [{ web_id: 12, file_id: 0, video_id: videoId }]);
  assert.deepEqual((await db.query("select * from novi_imported_collection_videos('preview-test',$1,12,1)", [scope])).rows, []);
  assert.deepEqual(await eligible("production-test"), []);
  assert.deepEqual(await eligible("preview-test", "b".repeat(64)), []);
  const dismiss = async (server, id = null, attempt = null, stopped = []) => (await db.query(
    "select novi_dismiss_content_imports($1,$2,$3,$4) as count", [server, id, attempt, JSON.stringify(stopped)],
  )).rows[0].count;
  assert.equal(await dismiss("preview-test", batchId, 1), 0, "a queued import stays visible");
  await db.query("update novi_content_import_items set state='failed' where batch_id=$1", [batchId]);
  const retry = attempt => db.query("select attempt from novi_retry_content_import('preview-test',$1,$2)", [batchId, attempt]);
  assert.deepEqual((await retry(1)).rows, [{ attempt: 2 }]);
  assert.equal(await dismiss("preview-test", null, null, [{ id: batchId, attempt: 1 }]), 0, "a stale failure cannot dismiss a retry");
  assert.equal(await dismiss("production-test", null, null, [{ id: batchId, attempt: 2 }]), 0);
  assert.equal(await dismiss("preview-test", batchId, 2, [{ id: batchId, attempt: 2 }]), 1, "a stopped workflow can be dismissed");
  assert.deepEqual((await retry(2)).rows, []);
  assert.equal(await start([collectionId]), "existing");
  assert.deepEqual(await eligible(), [{ web_id: 12, file_id: 0, video_id: videoId }], "dismissal preserves collection playback");
  await db.query("update novi_content_import_batches set dismissed_at=null where id=$1", [batchId]);
  await db.query("update novi_content_import_items set state='complete' where batch_id=$1", [batchId]);
  assert.equal(await dismiss("preview-test"), 1, "bulk clear includes completed batches");
  assert.equal(await dismiss("preview-test"), 0, "clearing twice is safe");
  await db.query("update novi_custom_collections set items='[]' where id=$1", [stored.new_collection_id]);
  assert.deepEqual(await eligible(), []);
  const migration = await readFile(new URL("../supabase/migrations/202612050003_my_content_import_reservation_age.sql", import.meta.url), "utf8");
  await db.exec("reset role");
  await db.query("insert into novi_content_import_sources(server_id,provider_scope,video_id,reservation) values ('preview-test',$1,$2,$3)", [scope, videoId, batchId]);
  await db.exec(migration);
  await db.exec(migration);
  await db.query("insert into novi_content_import_sources(server_id,provider_scope,video_id,reservation) values ('preview-test',$1,$2,$3)", [scope, otherVideoId, batchId]);
  const ages = await db.query("select video_id, reserved_at is not null as tracked from novi_content_import_sources order by video_id");
  assert.deepEqual(ages.rows, [{ video_id: otherVideoId, tracked: true }, { video_id: videoId, tracked: true }]);
  await db.exec("set role authenticated");
  await assert.rejects(dismiss("preview-test"), /permission denied/);
  await assert.rejects(retry(2), /permission denied/);
});

test("migration creates batches atomically, scopes collections, deduplicates requests and excludes browser roles", async t => {
  const db = freshPGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  for (const name of ["202611140001_custom_collections.sql", "202612050001_my_content_imports.sql", "202612050001_my_content_imports.sql"]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
  }
  await db.query("insert into novi_custom_collections(id,server_id,name) values ($1,'preview-test','Preview'),($2,'production-test','Production')", [collectionId, otherCollectionId]);
  await db.exec("set role service_role");
  const start = async (server, collections, videos = [videoId]) => (await db.query(
    "select novi_start_content_import($1,$2,$3,$4,$5,$6,false) as status", [server, batchId, admin, scope, videos, collections],
  )).rows[0].status;
  assert.equal(await start("preview-test", [otherCollectionId]), "collection_not_found");
  await assert.rejects(start("preview-test", [collectionId], ["invalid"]), /check constraint/);
  assert.equal(await start("preview-test", [collectionId]), "created");
  assert.equal(await start("preview-test", [collectionId]), "existing");
  assert.equal(await start("preview-test", [collectionId], [otherVideoId]), "conflict");
  assert.equal(await start("production-test", [otherCollectionId]), "created");
  const stored = await db.query("select server_id,video_id from novi_content_import_items order by server_id");
  assert.deepEqual(stored.rows, [{ server_id: "preview-test", video_id: videoId }, { server_id: "production-test", video_id: videoId }]);
  await db.exec("reset role; set role authenticated");
  await assert.rejects(db.query("select * from novi_content_import_batches"), /permission denied/);
  await assert.rejects(start("preview-test", [collectionId]), /permission denied/);
});

function fixture({ save = true, collections = [collectionId], videos = [videoId] } = {}) {
  const items = new Map(videos.map(id => [id, { video_id: id, web_id: null, file_id: null, state: "queued", error: null, airlock: "none", collections: {} }]));
  const sources = new Map();
  const events = [];
  const batch = { id: batchId, video_ids: videos, collection_ids: collections, provider_scope: scope, save_to_airlock: save, attempt: 1, created_at: new Date().toISOString() };
  const download = id => ({ id: id === videoId ? 12 : 13, ready: true, airlocked: false, sourceUrl: url(id), files: [{ id: 0, name: "video.mp4", mediaType: "video/mp4" }] });
  const store = {
    async item(_batch, id) { return items.get(id); },
    async update(_batch, id, patch) { items.set(id, { ...items.get(id), ...structuredClone(patch) }); },
    async source(_scope, id) { return sources.get(id) ?? null; },
    async reserve(_scope, id, reservation) {
      if (sources.has(id)) return false;
      sources.set(id, { web_id: null, reservation });
      return true;
    },
    async reclaimSource(_scope, id, previous, reservation) {
      if (sources.get(id)?.reservation !== previous || sources.get(id)?.web_id) return false;
      sources.set(id, { web_id: null, reservation, reserved_at: new Date().toISOString() });
      return true;
    },
    async recordSource(_scope, id, webId) { if (!sources.get(id)?.web_id) sources.set(id, { web_id: webId }); },
    async releaseSource(_scope, id, reservation) { if (sources.get(id)?.reservation === reservation) sources.delete(id); },
  };
  const client = {
    async listWebDownloads() { return []; },
    async webDownloadMayBeQueued() { return false; },
    async getWebDownload(id) { return download(id === 12 ? videoId : otherVideoId); },
    async createWebDownload(link) { events.push(["create", link]); return { webId: link === url(videoId) ? 12 : 13 }; },
    async setWebAirlocked(id) { events.push(["airlock", id]); return { ...download(videoId), airlocked: true }; },
  };
  const dependencies = { store, torbox: async () => client, async changeCollectionItems(id, refs) { events.push(["collection", id, refs[0]]); return { id }; } };
  const steps = { run: (_name, action) => action(), async sleep(name, seconds) { events.push(["sleep", name, seconds]); } };
  return { batch, client, dependencies, steps, items, events, sources, download, run: () => runImportBatch(batch, steps, dependencies) };
}

test("an ambiguous create is reconciled without another submission and does not stop another video", async () => {
  const f = fixture({ save: false, videos: [videoId, otherVideoId] });
  f.client.createWebDownload = async link => {
    f.events.push(["create", link]);
    if (link === url(videoId)) throw new TorBoxClientError("Provider request timed out", 502, "torbox_unavailable");
    return { webId: 13 };
  };
  f.client.listWebDownloads = async () => f.events.some(event => event[0] === "sleep") ? [f.download(videoId)] : [];
  await f.run();
  assert.deepEqual(f.events.filter(event => event[0] === "create"), [["create", url(videoId)], ["create", url(otherVideoId)]]);
  assert.equal(f.items.get(videoId).state, "complete");
  assert.equal(f.items.get(otherVideoId).state, "complete");
});

test("only an explicit retry can replace an aged hold after checking both provider lists", async () => {
  const f = fixture({ save: false });
  const stale = { web_id: null, reservation: "prior", reserved_at: new Date(Date.now() - 3_600_000).toISOString() };
  f.sources.set(videoId, stale);
  await f.run();
  assert.equal(f.events.filter(([event]) => event === "create").length, 0);
  f.batch.attempt = 2;
  f.client.webDownloadMayBeQueued = async () => true;
  await f.run();
  assert.equal(f.events.filter(([event]) => event === "create").length, 0);
  f.client.webDownloadMayBeQueued = async () => false;
  await f.run();
  assert.equal(f.events.filter(([event]) => event === "create").length, 1);
  assert.equal(f.items.get(videoId).state, "complete");
});

test("concurrent batches reserve one provider submission and reuse the provider ID", async () => {
  const first = fixture({ save: false }), second = fixture({ save: false });
  const sourceStore = first.dependencies.store;
  Object.assign(second.dependencies.store, {
    reserve: sourceStore.reserve, source: sourceStore.source, recordSource: sourceStore.recordSource, releaseSource: sourceStore.releaseSource,
  });
  await Promise.all([first.run(), second.run()]);
  assert.equal([...first.events, ...second.events].filter(event => event[0] === "create").length, 1);
  assert.equal(first.items.get(videoId).state, "complete");
  assert.equal(second.items.get(videoId).state, "complete");
});

test("a batch shares its first TorBox listing and fails visibly during a transport outage", async () => {
  const first = fixture({ save: false, videos: [videoId, otherVideoId] });
  let listings = 0;
  first.client.listWebDownloads = async () => { listings++; return []; };
  await first.run();
  assert.equal(listings, 1);
  assert.ok([...first.items.values()].every(item => item.state === "complete"));

  const second = fixture({ save: false });
  listings = 0;
  second.client.listWebDownloads = async () => { listings++; throw new TorBoxClientError("Transport failed", 502, "torbox_unavailable"); };
  await second.run();
  assert.equal(listings, 4);
  assert.equal(second.items.get(videoId).state, "failed");
  assert.equal(second.events.some(([event]) => event === "create"), false);
});

test("retry preserves finished destinations and polls a pending AirLock edit without repeating it", async () => {
  const f = fixture({ collections: [collectionId, otherCollectionId] });
  let confirmed = false, missing = true;
  f.client.setWebAirlocked = async () => { f.events.push(["airlock"]); return { ...f.download(videoId), airlockPending: true }; };
  f.client.listWebDownloads = async () => confirmed ? [{ ...f.download(videoId), airlocked: true }] : [];
  f.dependencies.changeCollectionItems = async id => { f.events.push(["collection", id]); return id === otherCollectionId && missing ? null : { id }; };
  await f.run();
  assert.equal(f.items.get(videoId).state, "failed");
  assert.deepEqual(f.items.get(videoId).collections, { [collectionId]: "added", [otherCollectionId]: "missing" });
  assert.equal(f.items.get(videoId).airlock, "pending");
  confirmed = true;
  missing = false;
  await f.run();
  assert.equal(f.items.get(videoId).state, "complete");
  assert.equal(f.events.filter(event => event[0] === "airlock").length, 1);
  assert.equal(f.events.filter(event => event[0] === "collection" && event[1] === collectionId).length, 1);
});

test("a rate-limited submission retries after the provider cooldown", async () => {
  const f = fixture({ save: false });
  let calls = 0;
  f.client.createWebDownload = async () => {
    if (++calls === 1) throw new TorBoxClientError("Rate limited", 429, "torbox_request_failed", 240);
    return { webId: 12 };
  };
  await f.run();
  assert.equal(calls, 2);
  assert.ok(f.events.some(event => event[0] === "sleep" && event[2] === 240));
  assert.equal(f.items.get(videoId).state, "complete");
});

test("one failed collection does not prevent later destinations from receiving the video", async () => {
  const f = fixture({ save: false, collections: [collectionId, otherCollectionId] });
  f.dependencies.changeCollectionItems = async id => {
    if (id === collectionId) throw new CollectionConflictError();
    return { id };
  };
  await f.run();
  assert.equal(f.items.get(videoId).state, "failed");
  assert.deepEqual(f.items.get(videoId).collections, { [collectionId]: "failed", [otherCollectionId]: "added" });
});
