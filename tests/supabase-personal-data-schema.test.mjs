import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const playlist = "playlist_33333333-3333-4333-8333-333333333333";
const stamp = "2026-10-13T12:00:00.000Z";
const progress = (id = 123, watchedAt = stamp) => ({ key: `movie:${id}`, tvdbId: id, mediaType: "movie", name: "Example", year: null, imdbId: null, seasonNumber: null, episodeNumber: null, episodeTvdbId: null, episodeName: null, imageUrl: null, playbackHref: "/watch/movie/123", positionSeconds: 45, durationSeconds: 100, completed: false, watchedAt });
const item = { mediaType: "movie", mediaId: "123", title: "Example", imageUrl: null, year: "2026", overview: "Synopsis", addedAt: stamp };

test("Supabase personal data migration enforces real PostgreSQL ownership and atomic writes", async (t) => {
  const db = freshPGlite();
  const migration = await readFile(new URL("../supabase/migrations/202610130001_personal_data.sql", import.meta.url), "utf8");
  const asUser = async (id) => {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? ""]);
    await db.exec(`set role ${id ? "authenticated" : "anon"}`);
  };
  const save = (items, removed = []) => db.query("select public.novi_save_progress($1::jsonb, $2::text[])", [JSON.stringify(items), removed]);
  const setItem = async (value = item, remove = false) => (await db.query("select public.novi_set_playlist_item($1,$2::jsonb,$3) as saved", [playlist, JSON.stringify(value), remove])).rows[0].saved;
  const count = async (table) => Number((await db.query(`select count(*) as count from public.${table}`)).rows[0].count);
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated, anon;
      grant execute on function auth.uid() to authenticated, anon;`);
    await db.query("insert into auth.users(id) values ($1),($2)", [alice, bob]);
    await db.exec(migration);
    await db.exec(migration);
    await asUser(alice);

    await t.test("newer progress wins, equal timestamps update, and invalid batches roll back", async () => {
      await save([progress()]);
      await save([{ ...progress(123, "2026-10-12T12:00:00.000Z"), positionSeconds: 1 }]);
      assert.equal((await db.query("select record from public.novi_playback_progress")).rows[0].record.positionSeconds, 45);
      await save([{ ...progress(), positionSeconds: 50 }]);
      assert.equal((await db.query("select record from public.novi_playback_progress")).rows[0].record.positionSeconds, 50);
      await assert.rejects(save([progress(456), { ...progress(789), name: null }]), /Invalid progress record/);
      assert.equal(await count("novi_playback_progress"), 1);
      await assert.rejects(save([progress(456)], ["invalid"]), /Invalid progress key/);
      assert.equal(await count("novi_playback_progress"), 1);
      await assert.rejects(save(Array.from({ length: 501 }, () => progress())), /500/);
      await save([progress(456)], ["movie:456"]);
      assert.equal(await count("novi_playback_progress"), 1);
    });

    await t.test("playlist RPC preserves timestamps and rolls back invalid changes", async () => {
      await db.query("insert into public.novi_playlists(id,user_id,name,updated_at) values ($1,$2,'Favorites','2020-01-01')", [playlist, alice]);
      assert.equal(await setItem(), true);
      assert.equal(await setItem({ ...item, title: "Updated", addedAt: "2026-10-14T12:00:00.000Z" }), true);
      const row = (await db.query("select record, added_at from public.novi_playlist_items")).rows[0];
      assert.equal(row.record.title, "Updated");
      assert.equal(row.record.addedAt, stamp);
      assert.equal(new Date(row.added_at).toISOString(), stamp);
      const updated = (await db.query("select updated_at from public.novi_playlists")).rows[0].updated_at;
      assert.ok(new Date(updated) > new Date("2020-01-01"));
      await assert.rejects(setItem({ ...item, title: "x".repeat(241) }), /Invalid playlist item/);
      assert.deepEqual((await db.query("select updated_at from public.novi_playlists")).rows[0].updated_at, updated);
      assert.equal(await count("novi_playlist_items"), 1);
    });

    await t.test("watchlist upsert keeps its first added timestamp", async () => {
      const upsert = async (record) => db.query(`insert into public.novi_watchlist(user_id,media_type,media_id,record,added_at)
        values ($1,'movie','123',$2::jsonb,$3) on conflict(user_id,media_type,media_id)
        do update set record=excluded.record, added_at=excluded.added_at`, [alice, JSON.stringify(record), record.addedAt]);
      await upsert({ ...item, metadata: {} });
      await upsert({ ...item, metadata: {}, title: "Renamed", addedAt: "2026-10-14T12:00:00.000Z" });
      const row = (await db.query("select record,added_at from public.novi_watchlist")).rows[0];
      assert.equal(row.record.title, "Renamed");
      assert.equal(row.record.addedAt, stamp);
      assert.equal(new Date(row.added_at).toISOString(), stamp);
    });

    await t.test("another account cannot read, mutate, or attach items to the owner's playlist", async () => {
      await asUser(bob);
      for (const table of ["novi_playback_progress", "novi_watchlist", "novi_playlists", "novi_playlist_items"]) {
        assert.equal(await count(table), 0);
        assert.equal((await db.query(`delete from public.${table} returning user_id`)).rows.length, 0);
      }
      assert.equal(await setItem(), false);
      assert.equal(await setItem(item, true), false);
      assert.equal((await db.query("update public.novi_playlists set name='Stolen' where id=$1 returning id", [playlist])).rows.length, 0);
      await assert.rejects(db.query("insert into public.novi_playlist_items(playlist_id,user_id,media_type,media_id,record,added_at) values($1,$2,'movie','456',$3::jsonb,$4)", [playlist, bob, JSON.stringify({ ...item, mediaId: "456" }), stamp]), /foreign key/);
      await assert.rejects(db.query("insert into public.novi_playback_progress(user_id,progress_key,record,watched_at) values($1,'movie:456',$2::jsonb,$3)", [alice, JSON.stringify(progress(456)), stamp]), /row-level security/);
      await save([{ ...progress(), user_id: alice }]);
      assert.equal((await db.query("select user_id from public.novi_playback_progress")).rows[0].user_id, bob);
      await save([], ["movie:123"]);
      assert.equal(await count("novi_playback_progress"), 0);
      await asUser(alice);
      assert.equal(await count("novi_playback_progress"), 1);
      assert.equal(await count("novi_playlist_items"), 1);
    });

    await t.test("anonymous privileges and unauthenticated RPC use are denied", async () => {
      await asUser(null);
      for (const table of ["novi_playback_progress", "novi_watchlist", "novi_playlists", "novi_playlist_items"]) await assert.rejects(count(table), /permission denied/);
      await assert.rejects(save([]), /permission denied/);
      await assert.rejects(setItem(), /permission denied/);
      await db.exec("set role authenticated");
      await assert.rejects(save([]), /Authentication required/);
      await assert.rejects(setItem(), /Authentication required/);
    });

    await t.test("owner removal and parent deletion remove only owned children", async () => {
      await asUser(alice);
      assert.equal(await setItem({ mediaType: "movie", mediaId: "123" }, true), true);
      assert.equal(await count("novi_playlist_items"), 0);
      assert.equal(await setItem(), true);
      await db.query("delete from public.novi_playlists where id=$1", [playlist]);
      assert.equal(await count("novi_playlist_items"), 0);
      assert.equal(await setItem(), false);
      await save([], ["movie:123"]);
      assert.equal(await count("novi_playback_progress"), 0);
    });
  } finally {
    await db.close();
  }
});
