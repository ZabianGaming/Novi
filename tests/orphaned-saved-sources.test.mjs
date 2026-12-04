import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createOrphanedSavedSourcesTask } from "../modules/maintenance/orphaned-saved-sources.ts";

const ACCOUNT = "a".repeat(64), OTHER = "b".repeat(64);
const hash = (n) => n.toString(16).padStart(40, "0");
const signal = new AbortController().signal;

test("the orphaned saved source task skips without a TorBox account and accumulates batches", async () => {
  const skipped = await createOrphanedSavedSourcesTask({ account: async () => null, prune: async () => { throw new Error("must not run"); } }).run({ cursor: null, signal, limit: 500 });
  assert.equal(skipped.outcome, "skipped"); assert.match(skipped.reason, /TorBox/);
  const calls = [];
  const first = await createOrphanedSavedSourcesTask({ account: async () => ACCOUNT, prune: async (account, limit) => { calls.push([account, limit]); return { removed: 500, more: true }; } }).run({ cursor: null, signal, limit: 500 });
  assert.deepEqual(first, { outcome: "more", result: { removed: 500, batches: 1 }, cursor: { removed: 500, batches: 1 } });
  const done = await createOrphanedSavedSourcesTask({ account: async () => ACCOUNT, prune: async () => ({ removed: 7, more: false }) }).run({ cursor: first.cursor, signal, limit: 500 });
  assert.deepEqual(done, { outcome: "done", result: { removed: 507, batches: 2 } });
  assert.deepEqual(calls, [[ACCOUNT, 500]]);
});

test("only saved sources with no mapping and no default reference are removed", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  for (const name of ["202611160002_saved_media_versions", "202611160003_saved_media_default_sources"]) await pg.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8"));
  const sql = await readFile(new URL("../supabase/migrations/202611180002_prune_orphaned_saved_sources.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table|drop |create table|insert into|update )/i, "additive: one function, no schema changes");
  await pg.exec(sql); await pg.exec(sql);

  const source = (account, n, server = "home") => pg.query("insert into public.novi_saved_media_torrents (server_id, account_scope, hash, magnet, title) values ($1, $2, $3, $4, 'Saved')", [server, account, hash(n), `magnet:?xt=urn:btih:${hash(n)}`]);
  const map = (account, n, tvdb, season, episode) => pg.query("insert into public.novi_saved_media_versions (server_id, account_scope, media_type, tvdb_id, season, episode, edition, label, hash, file_path, torrent_id, file_id) values ('home', $1, 'series', $2, $3, $4, 'theatrical', 'Saved', $5, $6, 1, 0)", [account, tvdb, season, episode, hash(n), `file-${n}-${episode}.mkv`]);
  // 1: season pack still mapped for two episodes → kept.
  await source(ACCOUNT, 1); await map(ACCOUNT, 1, 20, 1, 1); await map(ACCOUNT, 1, 20, 1, 2);
  // 2, 3, 4: episode sources whose mappings were all removed → orphaned.
  for (const n of [2, 3, 4]) await source(ACCOUNT, n);
  // 5: no mapping left but still a title's named default source → kept.
  await source(ACCOUNT, 5);
  await pg.query("insert into public.novi_saved_media_preferences (server_id, account_scope, media_type, tvdb_id, edition, default_source_hash) values ('home', $1, 'series', 30, 'theatrical', $2)", [ACCOUNT, hash(5)]);
  // 6: orphaned, but under another TorBox account; 7: orphaned on another server → kept.
  await source(OTHER, 6); await source(ACCOUNT, 7, "preview");

  const prune = async (limit) => (await pg.query("select public.novi_prune_orphaned_saved_media_torrents('home', $1, $2) as r", [ACCOUNT, limit])).rows[0].r;
  assert.deepEqual(await prune(2), { removed: 2, more: true }, "bounded batch");
  assert.deepEqual(await prune(2), { removed: 1, more: false });
  assert.deepEqual(await prune(2), { removed: 0, more: false }, "repeating is harmless");

  const left = (await pg.query("select server_id, account_scope, hash from public.novi_saved_media_torrents order by 1, 2, 3")).rows.map(row => `${row.server_id}:${row.account_scope[0]}:${Number.parseInt(row.hash, 16)}`);
  assert.deepEqual(left, ["home:a:1", "home:a:5", "home:b:6", "preview:a:7"]);
  assert.equal((await pg.query("select count(*)::int as n from public.novi_saved_media_versions")).rows[0].n, 2, "saved versions untouched");
  assert.equal((await pg.query("select count(*)::int as n from public.novi_saved_media_preferences")).rows[0].n, 1, "preferences untouched");
  await assert.rejects(pg.query("select public.novi_prune_orphaned_saved_media_torrents('home', 'not-an-account', 10)"));
  await assert.rejects(pg.query("select public.novi_prune_orphaned_saved_media_torrents('home', $1, 1001)", [ACCOUNT]));
  await pg.close();
});
