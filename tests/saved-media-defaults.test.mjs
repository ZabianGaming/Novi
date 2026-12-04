import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";

test("named defaults migrate legacy preferences, pin exact movies and shared TV sources, and isolate targets", async () => {
 const db = freshPGlite(), account = "b".repeat(64), hash = "a".repeat(40);
 try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls");
  await db.exec(await readFile(new URL("../supabase/migrations/202611160002_saved_media_versions.sql", import.meta.url), "utf8"));
  const source = { hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: "Pack", size: 1000 };
  const movie = (file, edition = "extended", tvdb_id = 1) => ({ media_type: "movie", tvdb_id, season: 0, episode: 0, edition, label: file, file_path: file, file_size: 100, torrent_id: 1, file_id: 0 });
  const save = (rows, preferred = false) => db.query("select novi_save_media_versions($1,$2,$3,$4,$5)", ["home", account, source, rows, preferred]);
  await save([movie("1080p.mkv")], true);
  const migration = await readFile(new URL("../supabase/migrations/202611160003_saved_media_default_sources.sql", import.meta.url), "utf8");
  await db.exec(migration); await db.exec(migration); await db.exec("set role service_role");
  const pref = async () => (await db.query("select * from novi_saved_media_preferences where server_id='home' and account_scope=$1 and tvdb_id=1 and media_type='movie'", [account])).rows[0];
  assert.equal((await pref()).edition, "extended"); assert.equal((await pref()).default_version_id, null);
  await save([movie("4K extended.mkv")]); await save([movie("Other movie.mkv", "extended", 2)]);
  const selected = (await db.query("select id from novi_saved_media_versions where file_path='4K extended.mkv'")).rows[0].id;
  const setDefault = (id, scope = account, target = 1, type = "movie", edition = null) => db.query("select novi_set_saved_media_default($1,$2,$3,$4,$5,$6)", ["home", scope, type, target, id, edition]);
  await setDefault(selected);
  assert.equal((await pref()).default_version_id, selected); assert.equal((await pref()).default_source_hash, hash);
  for (const args of [[selected, "c".repeat(64)], [selected, account, 2], [selected, account, 1, "series"], [selected, account, 1, "movie", "extended"]]) await assert.rejects(setDefault(...args));
  assert.equal((await pref()).default_version_id, selected, "failed changes leave the existing default intact");
  await db.query("update novi_saved_media_versions set label='My renamed copy' where id=$1", [selected]);
  assert.equal((await pref()).default_version_id, selected, "renaming does not change source identity");
  await setDefault(null, account, 1, "movie", "extended");
  assert.equal((await pref()).default_source_hash, null, "legacy edition changes clear source pins");
  await db.query("select novi_save_media_default_versions($1,$2,$3,$4)", ["home", account, source, [movie("1080p.mkv")]]);
  const first = (await db.query("select id from novi_saved_media_versions where file_path='1080p.mkv'")).rows[0].id;
  assert.equal((await pref()).default_version_id, first, "review-save selects the exact file atomically");
  await setDefault(null); assert.equal(await pref(), undefined);
  const episodes = [1, 2].map(episode => ({ ...movie(`S01E${episode}.mkv`, "unknown", 7), media_type: "series", season: 1, episode, file_id: episode }));
  await save(episodes, true);
  const tvPref = (await db.query("select * from novi_saved_media_preferences where tvdb_id=7")).rows[0];
  assert.equal(tvPref.default_source_hash, hash);
  await db.query("delete from novi_saved_media_versions where id=$1", [tvPref.default_version_id]);
  assert.equal((await db.query("select default_source_hash from novi_saved_media_preferences where tvdb_id=7")).rows[0].default_source_hash, hash, "TV priority survives removing its representative episode");
  assert.equal((await db.query("select count(*)::int n from novi_saved_media_versions where tvdb_id=7")).rows[0].n, 1);
  assert.equal((await db.query("select count(*)::int n from novi_saved_media_versions where tvdb_id=2")).rows[0].n, 1, "shared movie-pack mappings remain untouched");
  await db.exec("reset role; set role authenticated");
  await assert.rejects(setDefault(selected), /permission denied/);
  await assert.rejects(db.query("select novi_save_media_default_versions($1,$2,$3,$4)", ["home", account, source, [movie("No permission.mkv")]]), /permission denied/);
 } finally { await db.close(); }
});
