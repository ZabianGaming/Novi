import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

test("recent searches use owner-only PostgreSQL storage and atomic bounded mutations", async t => {
  const db = freshPGlite();
  const alice = "11111111-1111-4111-8111-111111111111", bob = "22222222-2222-4222-8222-222222222222";
  const as = async (id, role = id ? "authenticated" : "anon") => { await db.exec("reset role"); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id || ""]); await db.exec(`set role ${role}`); };
  const update = async (query, remove = false) => (await db.query("select public.novi_update_recent_search($1,$2) as value", [query, remove])).rows[0].value;
  const list = async () => (await db.query("select query from novi_recent_searches order by searched_at desc,query_key")).rows.map(row => row.query);
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated,anon; grant execute on function auth.uid() to authenticated,anon;`);
    await db.query("insert into auth.users(id) values($1),($2)", [alice, bob]);
    const migration = await readFile(new URL("../supabase/migrations/202610180013_recent_searches.sql", import.meta.url), "utf8");
    await db.exec(migration); await db.exec(migration);
    await t.test("adds trim and deduplicate; only the latest eight survive", async () => {
      await as(alice); assert.deepEqual(await update(" Dune "), ["Dune"]);
      assert.deepEqual(await update("dUnE"), ["dUnE"]); assert.deepEqual(await list(), ["dUnE"]);
      for (let i = 1; i <= 9; i++) await update(`Title ${i}`);
      assert.deepEqual(await list(), Array.from({ length: 8 }, (_, i) => `Title ${9 - i}`));
      await update("Title 2"); assert.equal((await list())[0], "Title 2"); assert.equal((await list()).length, 8);
    });
    await t.test("another account cannot read or overwrite the first account's history", async () => {
      await as(bob); assert.deepEqual(await list(), []); assert.deepEqual(await update("Private Bob"), ["Private Bob"]);
      assert.equal((await db.query("select count(*)::int as n from novi_recent_searches where user_id=$1", [alice])).rows[0].n, 0);
      await as(alice); assert.equal((await list()).length, 8); assert.ok(!(await list()).includes("Private Bob"));
      await assert.rejects(db.query("insert into novi_recent_searches(user_id,query_key,query) values($1,'spoof','spoof')", [bob]), /permission denied/);
      await assert.rejects(db.query("update novi_recent_searches set query='Spoof'"), /permission denied/);
      await assert.rejects(db.query("delete from novi_recent_searches"), /permission denied/);
    });
    await t.test("forget removes one normalized query without replacing other-device entries", async () => {
      await as(alice); await update("Device one"); await update("Device two");
      const after = await update(" DEVICE ONE ", true); assert.ok(!after.includes("Device one")); assert.ok(after.includes("Device two"));
      assert.deepEqual(await update("Missing entry", true), after);
      await as(bob); assert.deepEqual(await list(), ["Private Bob"]);
    });
    await t.test("invalid input and anonymous callers cannot mutate records", async () => {
      await as(alice); const before = await list();
      for (const [query, remove] of [[null, false], [" ", false], ["x", false], ["a".repeat(121), false], ["Valid", null]]) await assert.rejects(update(query, remove), /Invalid recent search/);
      assert.deepEqual(await list(), before);
      await as(null); await assert.rejects(update("Anonymous"), /permission denied/); await assert.rejects(list(), /permission denied/);
      await as(null, "authenticated"); await assert.rejects(update("No subject"), /Authentication required/);
    });
    await t.test("account removal cascades only its own searches", async () => {
      await db.exec("reset role"); await db.query("delete from auth.users where id=$1", [alice]);
      await as(bob); assert.deepEqual(await list(), ["Private Bob"]);
    });
  } finally { await db.close(); }
});
