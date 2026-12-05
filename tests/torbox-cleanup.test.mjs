import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { createTorBoxCleanupTask, torboxCleanupDecisions, TORBOX_CLEANUP_MIN_AGE_DAYS } from "../modules/maintenance/torbox-cleanup.ts";

const DAY = 24 * 60 * 60_000, now = Date.parse("2026-12-01T08:00:00Z");
const hash = index => index.toString(16).padStart(40, "0");
const iso = time => new Date(time).toISOString();
const download = (id, overrides = {}) => ({ id, name: `Release ${id}`, hash: hash(id), state: "completed", progress: 1, size: 1e9, ready: true, cached: true, airlocked: false, createdAt: iso(now - 20 * DAY), files: [], ...overrides });
const candidate = (id, overrides = {}) => ({ torrentId: id, hash: hash(id), addedAt: iso(now - 20 * DAY), ...overrides });

test("only unused torrents Novi created are removed; everything else is kept or forgotten", () => {
 const plan = {
  candidates: [
   candidate(1), // unused Novi add: removed
   candidate(2), // AirLocked: kept
   candidate(3), // still downloading: kept
   candidate(4), // saved version or default source: kept
   candidate(5), // being watched: kept
   candidate(6), // already in the account before Novi re-added it: record dropped, torrent kept
   candidate(7), // gone from TorBox: record dropped
   candidate(8, { hash: hash(80) }), // the ID now names a different torrent: record dropped
   candidate(9), // TorBox gave no creation time: kept, nothing is proven
  ],
  protectedHashes: [hash(4).toUpperCase()], protectedTorrentIds: [5],
 };
 const downloads = [download(1), download(2, { airlocked: true }), download(3, { ready: false }), download(4), download(5),
  download(6, { createdAt: iso(now - 200 * DAY) }), download(8), download(9, { createdAt: null }), download(10)];
 assert.deepEqual(torboxCleanupDecisions(plan, downloads), { remove: [1], forget: [6, 7, 8], kept: 5 });
});

function fixture(plan, downloads, overrides = {}) {
 const calls = { removed: [], forgotten: [], plans: [] };
 const task = createTorBoxCleanupTask({
  account: async () => "a".repeat(64), listing: async () => downloads, now: () => now,
  plan: async (account, cutoff, watchedSince) => { calls.plans.push({ cutoff, watchedSince }); return plan; },
  remove: async id => { calls.removed.push(id); },
  forget: async (_account, ids) => { calls.forgotten.push(...ids); return ids.length; },
  ...overrides,
 });
 return { task, calls };
}
const context = (limit, cursor = null) => ({ cursor, limit, signal: new AbortController().signal });

test("the weekly task removes in bounded batches and continues", async () => {
 const ids = [1, 2, 3];
 const { task, calls } = fixture({ candidates: ids.map(id => candidate(id)), protectedHashes: [], protectedTorrentIds: [] }, ids.map(id => download(id)));
 assert.equal(task.key, "torbox.remove-unused"); assert.equal(task.intervalDays, 7);
 const first = await task.run(context(2));
 assert.equal(first.outcome, "more"); assert.deepEqual(calls.removed, [1, 2]); assert.deepEqual(calls.forgotten, [1, 2]);
 assert.equal(calls.plans[0].cutoff.getTime(), now - TORBOX_CLEANUP_MIN_AGE_DAYS * DAY);
 assert.equal(calls.plans[0].watchedSince.getTime(), now - 30 * DAY);
 const last = await task.run(context(25, first.cursor));
 assert.equal(last.outcome, "done"); assert.equal(last.result.removed, 5, "totals carry across batches of one run");
});

test("the task changes nothing without TorBox or on an empty listing, and keeps removals recorded when TorBox fails", async () => {
 assert.equal((await fixture({ candidates: [], protectedHashes: [], protectedTorrentIds: [] }, [], { account: async () => null }).task.run(context(25))).outcome, "skipped");
 const empty = fixture({ candidates: [candidate(1)], protectedHashes: [], protectedTorrentIds: [] }, []);
 assert.equal((await empty.task.run(context(25))).outcome, "skipped"); assert.deepEqual(empty.calls.forgotten, []);
 const failing = fixture({ candidates: [candidate(1), candidate(2)], protectedHashes: [], protectedTorrentIds: [] }, [download(1), download(2)],
  { remove: async id => { if (id === 2) throw new Error("TorBox unavailable"); } });
 await assert.rejects(failing.task.run(context(25)), /TorBox unavailable/);
 assert.deepEqual(failing.calls.forgotten, [1], "the torrent already removed is forgotten before the failure is reported");
});

test("the cleanup migration records first adds, plans with protections and forgets by account", async () => {
 const db = freshPGlite();
 const file = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
 try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls");
  await db.exec(`create table public.novi_saved_media_torrents(server_id text, account_scope text, hash text);
   create table public.novi_saved_media_versions(server_id text, account_scope text, hash text, torrent_id bigint);
   create table public.novi_saved_media_preferences(server_id text, account_scope text, default_source_hash text);
   create table public.novi_playback_progress(user_id uuid, progress_key text, record jsonb, watched_at timestamptz);
   create table public.novi_curated_torrent_picks(server_id text, media_type text, scope integer, coverage integer[], hash text);
   create table public.novi_torbox_file_references(server_id text, account_scope text, item_key text, hash text);
   grant all on all tables in schema public to service_role;`);
  const sql = await file("202611250002_torbox_added_torrents.sql");
  await db.exec(sql); await db.exec(sql);
  const prepared = await file("202611280002_prepared_episode_intros.sql");
  await db.exec(prepared); await db.exec(prepared);
  await db.exec("set role service_role");
  const account = "a".repeat(64), other = "b".repeat(64);
  const record = (id, scope = account, purpose = "playback") => db.query("select novi_record_torbox_added_torrent('prod',$1,$2,$3,$4)", [scope, id, hash(id).toUpperCase(), purpose]);
  for (const id of [1, 2, 3, 4, 5]) await record(id);
  await record(6, other); await record(1);
  await db.exec("reset role; update novi_torbox_added_torrents set added_at = now() - interval '20 days' where torrent_id <> 5; set role service_role");
  await assert.rejects(db.exec("update novi_torbox_added_torrents set added_at = now()"), /permission denied/, "records are never made newer");
  await db.query("insert into novi_saved_media_torrents values('prod',$1,$2), ('prod',$3,$4)", [account, hash(2), other, hash(3)]);
  await db.query("insert into novi_saved_media_versions values('prod',$1,$2,4)", [account, hash(40)]);
  await db.query("insert into novi_saved_media_preferences values('prod',$1,$2)", [account, hash(41)]);
  await db.query("insert into novi_curated_torrent_picks values('prod','series',20000,array[20001,20002],$1),('prod','series',20001,array[20001],$2),('preview','series',20000,array[20001,20002],$3)", [hash(42), hash(43), hash(44)]);
  await db.query("insert into novi_torbox_file_references values('prod',$1,'item_series_tvdb_42_s1_e1',$2),('prod',$1,'item_series_tvdb_42_s1_e2',$2),('prod',$1,'item_series_tvdb_42_s1_e3',$3)", [account, hash(45), hash(46)]);
  await db.query("insert into novi_prepared_episode_intros values('prod',$1,'item_series_tvdb_42_s2_e1','source_torbox_99_2',1200,5,90,false,now())", [account]);
  await db.query(`insert into novi_playback_progress values
   (gen_random_uuid(),'a',jsonb_build_object('playbackHref','/watch/3/0?x=1','completed',false), now() - interval '90 days'),
   (gen_random_uuid(),'b',jsonb_build_object('playbackHref','/watch/9/0','completed',true), now() - interval '2 days'),
   (gen_random_uuid(),'c',jsonb_build_object('playbackHref','/watch/10/0','completed',true), now() - interval '60 days'),
   (gen_random_uuid(),'d',jsonb_build_object('playbackHref','/watch/local/x','completed',false), now())`);
  const plan = (await db.query("select novi_torbox_cleanup_plan('prod',$1,now() - interval '14 days',now() - interval '30 days',100) p", [account])).rows[0].p;
  assert.deepEqual(plan.candidates.map(row => row.torrentId), [1, 2, 3, 4], "only this account's records older than the cutoff");
  assert.equal(plan.candidates[0].hash, hash(1), "hashes are stored in lower case");
  assert.deepEqual([...plan.protectedHashes].sort(), [hash(2), hash(40), hash(41), hash(42), hash(45)].sort());
  assert.deepEqual([...plan.protectedTorrentIds].sort((a, b) => a - b), [3, 4, 9], "unfinished, recent and saved files; not old finished ones");
  assert.equal((await db.query("select novi_forget_torbox_added_torrents('prod',$1,array[1,2,6]::bigint[]) n", [account])).rows[0].n, 2, "never another account's records");
  assert.equal((await db.query("select count(*)::int n from novi_torbox_added_torrents")).rows[0].n, 4);
  await db.exec("reset role; set role authenticated");
  await assert.rejects(record(7), /permission denied/);
  await assert.rejects(db.query("select * from novi_prepared_episode_intros"), /permission denied/);
 } finally { await db.close(); }
});

test("singles superseded by a season pack skip the age wait and keep only a one-day watch protection", async () => {
 const db = freshPGlite();
 const file = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
 try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls");
  await db.exec(`create table public.novi_saved_media_torrents(server_id text, account_scope text, hash text);
   create table public.novi_saved_media_versions(server_id text, account_scope text, hash text, torrent_id bigint);
   create table public.novi_saved_media_preferences(server_id text, account_scope text, default_source_hash text);
   create table public.novi_playback_progress(user_id uuid, progress_key text, record jsonb, watched_at timestamptz);
   create table public.novi_curated_torrent_picks(server_id text, media_type text, scope integer, coverage integer[], hash text);
   create table public.novi_torbox_file_references(server_id text, account_scope text, item_key text, hash text);
   grant all on all tables in schema public to service_role;`);
  for (const name of ["202611250002_torbox_added_torrents.sql", "202611280002_prepared_episode_intros.sql", "202612010001_superseded_torbox_torrents.sql", "202612010001_superseded_torbox_torrents.sql"]) await db.exec(await file(name));
  await db.exec("set role service_role");
  const account = "a".repeat(64), other = "b".repeat(64);
  for (const id of [1, 2, 3, 4, 5]) await db.query("select novi_record_torbox_added_torrent('prod',$1,$2,$3,'playback')", [account, id, hash(id)]);
  await db.query("select novi_record_torbox_added_torrent('prod',$1,7,$2,'playback')", [other, hash(7)]);
  await db.exec("reset role; update novi_torbox_added_torrents set added_at = now() - interval '20 days' where torrent_id = 5; set role service_role");
  const mark = ids => db.query("select novi_mark_torbox_torrents_superseded('prod',$1,$2::bigint[]) n", [account, ids]);
  assert.equal((await mark([1, 2, 3, 4, 7, 99])).rows[0].n, 4, "only this account's recorded torrents");
  assert.equal((await mark([1])).rows[0].n, 0, "the first mark is kept");
  await assert.rejects(db.exec("update novi_torbox_added_torrents set added_at = now()"), /permission denied/, "records are still never made newer");
  await db.query("insert into novi_saved_media_versions values('prod',$1,$2,4)", [account, hash(4)]);
  await db.query(`insert into novi_playback_progress values
   (gen_random_uuid(),'a',jsonb_build_object('playbackHref','/watch/1/0','completed',false), now() - interval '3 days'),
   (gen_random_uuid(),'b',jsonb_build_object('playbackHref','/watch/2/0','completed',false), now() - interval '2 hours'),
   (gen_random_uuid(),'c',jsonb_build_object('playbackHref','/watch/5/0','completed',false), now() - interval '3 days')`);
  const plan = (await db.query("select novi_torbox_cleanup_plan('prod',$1,now() - interval '14 days',now() - interval '30 days',100) p", [account])).rows[0].p;
  assert.deepEqual(plan.candidates.map(row => [row.torrentId, row.superseded]), [[1, true], [2, true], [3, true], [4, true], [5, false]], "superseded first, regardless of age");
  assert.deepEqual([...plan.protectedTorrentIds].sort((a, b) => a - b), [2, 4, 5], "a superseded single is kept only while watched in the last day; saved versions and unmarked torrents keep their protections");
  await db.exec("reset role; set role authenticated");
  await assert.rejects(mark([1]), /permission denied/);
 } finally { await db.close(); }
});
