import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFile } from "node:fs/promises";
import { videoDurations, pruneVideoDurations, resetVideoDurations } from "../modules/my-content/durations.ts";

const names = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
Object.assign(process.env, { SUPABASE_URL: "https://durations.example.test", SUPABASE_SECRET_KEY: "durations-secret", NOVI_SERVER_ID: "family-preview" });
const originalFetch = globalThis.fetch;
after(() => { globalThis.fetch = originalFetch; for (const name of names) if (previous[name] === undefined) delete process.env[name]; else process.env[name] = previous[name]; });

/** A fake store that records calls. */
function memoryStore(rows = {}, { failRead = false } = {}) {
  const calls = { read: [], write: [], prune: [] };
  return {
    calls, rows,
    async read(keys) { calls.read.push(keys); if (failRead) throw Object.assign(new Error("down"), { code: "collection_storage_unavailable" }); return new Map(keys.filter((key) => rows[key]).map((key) => [key, rows[key]])); },
    async write(key, seconds) { calls.write.push([key, seconds]); rows[key] = seconds; },
    async prune(keep) { calls.prune.push(keep); return 2; },
  };
}

test("recorded runtimes come from Supabase in one read; only new videos go to TorBox and are recorded", async () => {
  resetVideoDurations();
  const store = memoryStore({ "1:0": 600 });
  const lookups = [];
  const result = await videoDurations("scope-s", [{ webId: 1, fileId: 0 }, { webId: 2, fileId: 0 }], async (webId) => { lookups.push(webId); return 125; }, 500, store);
  assert.deepEqual([...result].sort(), [["1:0", 600], ["2:0", 125]]);
  assert.deepEqual(lookups, [2]);
  assert.equal(store.calls.read.length, 1);
  assert.deepEqual(store.calls.write, [["2:0", 125]]);
  // A fresh isolate reads both from Supabase and asks TorBox for nothing.
  resetVideoDurations();
  await videoDurations("scope-s", [{ webId: 1, fileId: 0 }, { webId: 2, fileId: 0 }], async () => { throw new Error("not needed"); }, 500, store);
  assert.deepEqual(store.calls.write, [["2:0", 125]]);
});

test("when Supabase is unavailable, runtimes still load from TorBox", async () => {
  resetVideoDurations();
  const store = memoryStore({}, { failRead: true });
  const result = await videoDurations("scope-t", [{ webId: 3, fileId: 1 }], async () => 90, 500, store);
  assert.equal(result.get("3:1"), 90);
  assert.equal(store.calls.write.length, 0, "no writes while storage is down");
});

test("cleanup needs a non-empty list and is attempted at most every six hours per isolate", async () => {
  resetVideoDurations();
  const store = memoryStore();
  const unscheduled = async () => false;
  assert.equal(await pruneVideoDurations([], store, unscheduled), null, "an empty list never prunes");
  assert.equal(await pruneVideoDurations(["1:0"], store, unscheduled), 2);
  assert.equal(await pruneVideoDurations(["1:0"], store, unscheduled), null);
  assert.deepEqual(store.calls.prune, [["1:0"]]);
  assert.equal(await pruneVideoDurations(["1:0"], null, unscheduled), null);
});

test("once scheduled maintenance owns the cleanup, page loads no longer prune", async () => {
  resetVideoDurations();
  const store = memoryStore();
  assert.equal(await pruneVideoDurations(["1:0"], store, async () => true), null);
  assert.deepEqual(store.calls.prune, []);
});

test("the Supabase store reads, records and prunes only this server's rows", async () => {
  const requests = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init); const url = new URL(request.url);
    const body = request.method === "GET" ? null : await request.json().catch(() => null);
    requests.push({ method: request.method, url, body });
    assert.equal(url.origin, "https://durations.example.test");
    if (url.pathname.endsWith("/rpc/novi_prune_custom_video_durations")) return Response.json(body.p_keep.length ? 3 : -1);
    if (request.method === "GET") return Response.json([{ video_key: "1:0", duration_seconds: 4831 }]);
    return new Response(null, { status: 201 });
  };
  const { supabaseDurationStore } = await import("../modules/my-content/duration-store.ts");
  const keys = Array.from({ length: 250 }, (_, index) => `${index + 1}:0`);
  const found = await supabaseDurationStore.read(keys);
  assert.equal(found.get("1:0"), 4831);
  const reads = requests.filter((request) => request.method === "GET");
  assert.equal(reads.length, 2, "large lists are read in chunks");
  for (const read of reads) assert.equal(read.url.searchParams.get("server_id"), "eq.family-preview");
  await supabaseDurationStore.write("7:0", 725);
  const write = requests.find((request) => request.method === "POST" && request.url.pathname.endsWith("/novi_custom_video_durations"));
  assert.deepEqual({ ...write.body, recorded_at: undefined }, { server_id: "family-preview", video_key: "7:0", duration_seconds: 725, recorded_at: undefined });
  assert.equal(write.url.searchParams.get("on_conflict"), "server_id,video_key");
  assert.equal(await supabaseDurationStore.prune(["7:0"]), 3);
  const rpc = requests.find((request) => request.url.pathname.endsWith("/rpc/novi_prune_custom_video_durations"));
  assert.deepEqual(rpc.body, { p_server_id: "family-preview", p_keep: ["7:0"] });
  globalThis.fetch = originalFetch;
});

test("the migration is additive, validates rows and prunes at most once per 30 days per server", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  const sql = await readFile(new URL("../supabase/migrations/202611140003_custom_video_durations.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_custom_(video_durations|content_upkeep))|drop |create or replace function (?!public\.novi_prune_custom_video_durations))/i, "touches nothing else");
  await pg.exec(sql);
  await pg.exec(sql); // re-running is harmless
  const insert = (server, key, seconds) => pg.query("insert into public.novi_custom_video_durations (server_id, video_key, duration_seconds) values ($1, $2, $3)", [server, key, seconds]);
  await insert("family-preview", "1:0", 4831);
  await insert("family-preview", "2:0", 60);
  await insert("family-production", "2:0", 60);
  for (const [label, values] of [["bad key", ["family-preview", "web:1:0", 5]], ["zero length", ["family-preview", "3:0", 0]], ["bad server", ["-x", "3:0", 5]], ["duplicate", ["family-preview", "1:0", 9]]]) {
    await assert.rejects(insert(...values), undefined, label);
  }
  const prune = async (server, keep) => (await pg.query("select public.novi_prune_custom_video_durations($1, $2::text[]) as removed", [server, keep])).rows[0].removed;
  assert.equal(await prune("family-preview", []), -1, "an empty list never prunes");
  assert.equal(await prune("family-preview", ["1:0"]), 1);
  assert.deepEqual((await pg.query("select server_id, video_key from public.novi_custom_video_durations order by 1, 2")).rows, [
    { server_id: "family-preview", video_key: "1:0" }, { server_id: "family-production", video_key: "2:0" },
  ], "only this server's missing videos are removed");
  await insert("family-preview", "5:0", 30);
  assert.equal(await prune("family-preview", ["1:0"]), -1, "skipped within 30 days");
  await pg.exec("update public.novi_custom_content_upkeep set durations_pruned_at = now() - interval '31 days'");
  assert.equal(await prune("family-preview", ["1:0"]), 1, "runs again after 30 days");
  const grants = await pg.query("select grantee from information_schema.role_table_grants where table_name in ('novi_custom_video_durations','novi_custom_content_upkeep') and grantee in ('anon','authenticated')");
  assert.equal(grants.rows.length, 0);
  const execute = await pg.query("select grantee from information_schema.routine_privileges where routine_name = 'novi_prune_custom_video_durations' and grantee in ('PUBLIC','anon','authenticated')");
  assert.equal(execute.rows.length, 0, "only service_role may call it");
  await pg.close();
});
