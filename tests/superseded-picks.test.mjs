import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createSupersededPicksTask } from "../modules/maintenance/superseded-picks.ts";

const ACCOUNT = "a".repeat(64), OTHER = "b".repeat(64);
const hash = (n) => n.toString(16).padStart(40, "0");
const signal = new AbortController().signal;

test("the task skips without a TorBox account and accumulates batches", async () => {
  const skipped = await createSupersededPicksTask({ account: async () => null, retire: async () => { throw new Error("must not run"); } }).run({ cursor: null, signal, limit: 200 });
  assert.equal(skipped.outcome, "skipped"); assert.match(skipped.reason, /TorBox/);
  const calls = [];
  const task = createSupersededPicksTask({ account: async () => ACCOUNT, retire: async (account, limit) => { calls.push([account, limit]); return { retired: 200, torrents: 3, more: true }; } });
  const first = await task.run({ cursor: null, signal, limit: 200 });
  assert.deepEqual(first, { outcome: "more", result: { retired: 200, torrents: 3, batches: 1 }, cursor: { retired: 200, torrents: 3, batches: 1 } });
  const done = await createSupersededPicksTask({ account: async () => ACCOUNT, retire: async () => ({ retired: 4, torrents: 1, more: false }) }).run({ cursor: first.cursor, signal, limit: 200 });
  assert.deepEqual(done, { outcome: "done", result: { retired: 204, torrents: 4, batches: 2 } });
  assert.deepEqual(calls, [[ACCOUNT, 200]]);
});

test("only picks fully superseded by a Standard-edition manual mapping are retired; shared packs and other data are preserved", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  for (const name of ["202611070001_torrent_curation", "202611160002_saved_media_versions"]) await pg.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8"));
  const sql = await readFile(new URL("../supabase/migrations/202611180001_retire_superseded_picks.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table|drop |create table|insert into)/i, "additive: one function, no schema or marker writes");
  await pg.exec(sql); await pg.exec(sql);

  const torrent = (server, n) => pg.query("insert into public.novi_curated_torrents (server_id, hash, magnet, title) values ($1, $2, $3, $4) on conflict do nothing", [server, hash(n), `magnet:?xt=urn:btih:${hash(n)}`, `Release ${n}`]);
  const pick = async (server, type, tvdb, scope, coverage, n) => { await torrent(server, n); await pg.query("insert into public.novi_curated_torrent_picks (server_id, media_type, tvdb_id, scope, coverage, hash, preset, score, observed_at) values ($1, $2, $3, $4, $5::integer[], $6, 'balanced', 1, '2026-11-01')", [server, type, tvdb, scope, coverage, hash(n)]); };
  const manual = async (account, type, tvdb, season, episode, edition, n = 900) => {
    await pg.query("insert into public.novi_saved_media_torrents (server_id, account_scope, hash, magnet, title) values ('home', $1, $2, $3, 'Manual') on conflict do nothing", [account, hash(n), `magnet:?xt=urn:btih:${hash(n)}`]);
    await pg.query("insert into public.novi_saved_media_versions (server_id, account_scope, media_type, tvdb_id, season, episode, edition, label, hash, file_path, torrent_id, file_id) values ('home', $1, $2, $3, $4, $5, $6, 'Manual', $7, $8, 1, 0)", [account, type, tvdb, season, episode, edition, hash(n), `file-${tvdb}-${season}-${episode}-${edition}.mkv`]);
  };
  // Movie pack shared by movies 10 and 11; only 10 is manually mapped (theatrical).
  await pick("home", "movie", 10, 0, [], 1); await pick("home", "movie", 11, 0, [], 1); await manual(ACCOUNT, "movie", 10, 0, 0, "theatrical");
  // Movie 12: only an extended manual mapping → automatic Standard pick kept.
  await pick("home", "movie", 12, 0, [], 2); await manual(ACCOUNT, "movie", 12, 0, 0, "extended");
  // Movie 13: unknown-edition manual mapping counts as Standard → retired, torrent unused → removed.
  await pick("home", "movie", 13, 0, [], 3); await manual(ACCOUNT, "movie", 13, 0, 0, "unknown");
  // Movie 14: mapped only under another TorBox account → kept.
  await pick("home", "movie", 14, 0, [], 4); await manual(OTHER, "movie", 14, 0, 0, "theatrical");
  // Series 20 season 1 pack (episodes 1–3): episodes 1 and 2 mapped → kept. Season 2 pack: both mapped → retired.
  await pick("home", "series", 20, 10000, [10001, 10002, 10003], 5); await manual(ACCOUNT, "series", 20, 1, 1, "theatrical"); await manual(ACCOUNT, "series", 20, 1, 2, "unknown");
  await pick("home", "series", 20, 20000, [20001, 20002], 6); await manual(ACCOUNT, "series", 20, 2, 1, "unknown"); await manual(ACCOUNT, "series", 20, 2, 2, "theatrical");
  // Another server's identical pick is never touched.
  await pick("preview", "movie", 10, 0, [], 1);

  const retire = async (limit) => (await pg.query("select public.novi_retire_superseded_curated_picks('home', $1, $2) as r", [ACCOUNT, limit])).rows[0].r;
  assert.deepEqual(await retire(2), { retired: 2, torrents: 1, more: true }, "bounded batch");
  assert.deepEqual(await retire(2), { retired: 1, torrents: 1, more: false });
  assert.deepEqual(await retire(2), { retired: 0, torrents: 0, more: false }, "repeating is harmless");

  const picks = (await pg.query("select server_id, media_type, tvdb_id, scope from public.novi_curated_torrent_picks order by 1, 2, 3, 4")).rows.map(row => `${row.server_id}:${row.media_type}:${row.tvdb_id}:${row.scope}`);
  assert.deepEqual(picks, ["home:movie:11:0", "home:movie:12:0", "home:movie:14:0", "home:series:20:10000", "preview:movie:10:0"]);
  const torrents = (await pg.query("select server_id, hash from public.novi_curated_torrents order by 1, 2")).rows.map(row => `${row.server_id}:${row.hash.slice(-1)}`);
  assert.deepEqual(torrents, ["home:1", "home:2", "home:4", "home:5", "preview:1"], "shared pack 1 stays for movie 11; unused 3 and 6 go");
  assert.equal((await pg.query("select count(*)::int as n from public.novi_saved_media_versions")).rows[0].n, 8, "manual mappings untouched");
  await assert.rejects(pg.query("select public.novi_retire_superseded_curated_picks('home', 'not-an-account', 10)"));
  await assert.rejects(pg.query("select public.novi_retire_superseded_curated_picks('home', $1, 0)", [ACCOUNT]));
  await pg.close();
});
