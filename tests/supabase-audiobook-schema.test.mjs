import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
const record = { bookId: "OL123W", title: "Example", author: "Writer", coverUrl: null, chapterIndex: 0, positionSeconds: 45, totalPositionSeconds: 45, durationSeconds: 100, playbackRate: 1, completed: false, updatedAt: "2026-10-13T12:00:00.000Z" };
const tables = ["novi_audiobook_progress", "novi_audiobook_follows", "novi_audiobook_bookmarks"];

test("audiobook cloud schema validates records and isolates accounts", async (t) => {
  const db = freshPGlite();
  const migration = await readFile(new URL("../supabase/migrations/202610130002_audiobook_personal_data.sql", import.meta.url), "utf8");
  const asUser = async (id) => {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id ?? ""]);
    await db.exec(`set role ${id ? "authenticated" : "anon"}`);
  };
  const save = (value) => db.query("select public.novi_save_listening_progress($1::jsonb)", [JSON.stringify(value)]);
  const count = async (table) => Number((await db.query(`select count(*) as n from public.${table}`)).rows[0].n);
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated,anon;
      grant execute on function auth.uid() to authenticated,anon;`);
    await db.query("insert into auth.users values($1),($2)", [alice, bob]);
    await db.exec(migration);
    await asUser(alice);
    await save(record);
    await db.exec("reset role");
    await db.exec(migration);
    await asUser(alice);

    await t.test("reruns preserve data and older listening updates cannot overwrite it", async () => {
      assert.equal(await count(tables[0]), 1);
      await save({ ...record, positionSeconds: 1, updatedAt: "2026-10-12T12:00:00.000Z" });
      assert.equal((await db.query("select record from public.novi_audiobook_progress")).rows[0].record.positionSeconds, 45);
      await save({ ...record, positionSeconds: 50 });
      assert.equal((await db.query("select record from public.novi_audiobook_progress")).rows[0].record.positionSeconds, 50);
    });

    await t.test("invalid progress and server-local asset IDs are rejected", async () => {
      for (const patch of [{ bookId: "bad" }, { title: null }, { author: "x".repeat(241) }, { chapterIndex: 0.5 }, { chapterIndex: -1 }, { positionSeconds: -1 }, { totalPositionSeconds: null }, { durationSeconds: "Infinity" }, { playbackRate: 2.1 }, { coverUrl: "http://example.com/a.jpg" }, { completed: 1 }, { updatedAt: "infinity" }, { updatedAt: "bad" }, { assetId: null }]) {
        await assert.rejects(save({ ...record, ...patch }), /Invalid listening progress/);
      }
      await assert.rejects(db.query("insert into public.novi_audiobook_progress values($1,'OL999W',$2::jsonb,$3)", [alice, JSON.stringify(record), record.updatedAt]), /check constraint/);
      assert.equal(await count(tables[0]), 1);
    });

    await t.test("follows and bookmarks validate inputs and retain timestamps", async () => {
      await db.query("insert into public.novi_audiobook_follows(user_id,author_id,author_name,followed_at) values($1,'OL123A','Writer','2020-01-01')", [alice]);
      await db.query("insert into public.novi_audiobook_follows(user_id,author_id,author_name) values($1,'OL123A','Renamed') on conflict(user_id,author_id) do update set author_name=excluded.author_name", [alice]);
      assert.equal(new Date((await db.query("select followed_at from public.novi_audiobook_follows")).rows[0].followed_at).getUTCFullYear(), 2020);
      await db.query("insert into public.novi_audiobook_bookmarks(user_id,book_id,chapter_index,position_seconds,note) values($1,'OL123W',0,45,'Remember')", [alice]);
      for (const [book, chapter, position, note] of [["bad", 0, 0, ""], ["OL123W", -1, 0, ""], ["OL123W", 0, -1, ""], ["OL123W", 0, "Infinity", ""], ["OL123W", 0, "NaN", ""], ["OL123W", 0, 0, "x".repeat(501)]]) {
        await assert.rejects(db.query("insert into public.novi_audiobook_bookmarks(user_id,book_id,chapter_index,position_seconds,note) values($1,$2,$3,$4,$5)", [alice, book, chapter, position, note]), /check constraint/);
      }
      await assert.rejects(db.query("insert into public.novi_audiobook_follows(user_id,author_id,author_name) values($1,'bad','Writer')", [alice]), /check constraint/);
    });

    await t.test("other accounts cannot read, change, delete, or forge ownership", async () => {
      await asUser(bob);
      for (const table of tables) {
        assert.equal(await count(table), 0);
        assert.equal((await db.query(`update public.${table} set user_id=$1 returning user_id`, [bob])).rows.length, 0);
        assert.equal((await db.query(`delete from public.${table} returning user_id`)).rows.length, 0);
      }
      await assert.rejects(db.query("insert into public.novi_audiobook_follows(user_id,author_id,author_name) values($1,'OL456A','Writer')", [alice]), /row-level security/);
      await assert.rejects(db.query("insert into public.novi_audiobook_bookmarks(user_id,book_id,chapter_index,position_seconds) values($1,'OL123W',0,0)", [alice]), /row-level security/);
      await assert.rejects(db.query("insert into public.novi_audiobook_progress values($1,'OL123W',$2::jsonb,$3)", [alice, JSON.stringify(record), record.updatedAt]), /row-level security/);
      await save({ ...record, user_id: alice });
      assert.equal((await db.query("select user_id from public.novi_audiobook_progress")).rows[0].user_id, bob);
      await asUser(alice);
      for (const table of tables) assert.equal(await count(table), 1);
    });

    await t.test("anonymous table/RPC access and missing authentication are denied", async () => {
      await asUser(null);
      for (const table of tables) await assert.rejects(count(table), /permission denied/);
      await assert.rejects(save(record), /permission denied/);
      await db.exec("set role authenticated");
      await assert.rejects(save(record), /Authentication required/);
    });

    await t.test("account deletion cascades without deleting another account's progress", async () => {
      await db.exec("reset role");
      await db.query("delete from auth.users where id=$1", [alice]);
      await asUser(alice);
      for (const table of tables) assert.equal(await count(table), 0);
      await asUser(bob);
      assert.equal(await count(tables[0]), 1);
    });
  } finally { await db.close(); }
});
