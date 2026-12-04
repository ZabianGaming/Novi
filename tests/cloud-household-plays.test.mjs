import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { householdPlays, tallyPlays } from "../modules/discovery/household.ts";

const NOW = new Date("2026-10-18T12:00:00Z");
const daysAgo = days => new Date(NOW.getTime() - days * 86400000).toISOString();

test("cloud household counts aggregate existing progress with server isolation and no SQLite", async t => {
  const keys = ["NOVI_CONFIGURATION_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID", "NOVI_OWNER_EMAIL"];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]])); const oldFetch = globalThis.fetch;
  Object.assign(process.env, { NOVI_CONFIGURATION_STORE: "supabase", SUPABASE_URL: "https://household.example.test", SUPABASE_SECRET_KEY: "household-service-key", NOVI_SERVER_ID: "home", NOVI_OWNER_EMAIL: "OWNER@example.test " });
  const db = freshPGlite(); let failure = null; let calls = 0;
  const local = { prepare() { throw new Error("Cloud statistics must not read SQLite"); } };
  const rpc = (server = "home", owner = "owner@example.test", now = NOW.toISOString()) => db.query("select public.novi_household_plays($1,$2,$3) as value", [server, owner, now]);
  const userId = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
  const records = [];
  const add = async (user, id, days, type = "movie", episode = null) => {
    const record = { key: `${type}:${id}${episode === null ? "" : `:s1:e${episode}`}`, tvdbId: id, mediaType: type, name: "Example", positionSeconds: 20, durationSeconds: 100, completed: false, watchedAt: daysAgo(days), ...(episode === null ? {} : { seasonNumber: 1, episodeNumber: episode }) };
    records.push({ user, mediaType: type, tvdbId: id, watchedAt: record.watchedAt });
    await db.query("insert into novi_playback_progress(user_id,progress_key,record,watched_at) values($1,$2,$3::jsonb,$4)", [userId(user), record.key, JSON.stringify(record), record.watchedAt]);
  };
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key, email text, raw_app_meta_data jsonb not null default '{}', raw_user_meta_data jsonb not null default '{}', deleted_at timestamptz, banned_until timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to anon,authenticated; grant execute on function auth.uid() to anon,authenticated;`);
    await db.exec(await readFile(new URL("../supabase/migrations/202610130001_personal_data.sql", import.meta.url), "utf8"));
    const migration = await readFile(new URL("../supabase/migrations/202610180012_household_plays.sql", import.meta.url), "utf8");
    await db.exec(migration); await db.exec(migration);
    for (const [number, email, app, user] of [
      [1, "alice@example.test", { novi_access: true, novi_server_id: "home" }, {}],
      [2, "bob@example.test", { novi_access: true, novi_server_id: "home" }, {}],
      [3, "away@example.test", { novi_access: true, novi_server_id: "away" }, {}],
      [4, "revoked@example.test", { novi_access: false, novi_server_id: "home" }, {}],
      [5, "OWNER@example.test", {}, {}],
      [6, "spoof@example.test", {}, { novi_access: true, novi_server_id: "home" }],
      [7, "string@example.test", { novi_access: "true", novi_server_id: "home" }, {}],
    ]) await db.query("insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values($1,$2,$3::jsonb,$4::jsonb)", [userId(number), email, JSON.stringify(app), JSON.stringify(user)]);
    await add(1, 1, 1); await add(2, 1, 2); await add(5, 1, 3);
    await add(1, 1, 1, "series", 1); await add(1, 1, 20, "series", 2);
    await add(1, 2, 14); await add(1, 3, 28); await add(1, 4, 29); await add(1, 5, -1);
    for (const user of [3, 4, 6, 7]) await add(user, 99, 1);
    globalThis.fetch = async (input, init) => {
      calls++; const request = new Request(input, init); const url = new URL(request.url);
      assert.equal(url.origin, "https://household.example.test"); assert.equal(url.pathname, "/rest/v1/rpc/novi_household_plays");
      assert.equal(request.headers.get("apikey"), "household-service-key");
      const body = await request.json(); assert.equal(body.p_server_id, "home"); assert.equal(body.p_owner_email, "owner@example.test"); assert.equal(body.p_now, NOW.toISOString());
      if (failure === "network") throw new Error("private SDK token secret");
      if (failure === "http") return Response.json({ message: "private SDK token secret" }, { status: 503 });
      if (failure === "shape") return Response.json({ current: [], previous: {} });
      return Response.json((await rpc(body.p_server_id, body.p_owner_email, body.p_now)).rows[0].value);
    };
    await t.test("the aggregate matches the local calculation including exact boundaries and future rows", async () => {
      await db.exec("set role service_role");
      const expected = tallyPlays(records.filter(row => [1, 2, 5].includes(row.user)), NOW);
      assert.deepEqual(await householdPlays(undefined, NOW), expected);
      assert.deepEqual(await householdPlays(local, NOW), expected);
      assert.equal(expected.current["movie:1"], 3); assert.equal(expected.previous["movie:2"], 1); assert.equal(expected.current["movie:3"], undefined);
      assert.equal(calls, 2);
      assert.equal((await rpc("away", null)).rows[0].value.current["movie:99"], 1);
      assert.deepEqual((await rpc("empty", null)).rows[0].value, { current: {}, previous: {} });
      await assert.rejects(rpc("invalid scope"), /Invalid household/);
      await assert.rejects(rpc("home", null, "infinity"), /Invalid household/);
    });
    await t.test("membership revocation, soft deletion and active bans remove a member's signal", async () => {
      await db.exec("reset role");
      for (const change of ["raw_app_meta_data='{}'", "deleted_at=now()", "banned_until='2100-01-01'"]) {
        await db.query(`update auth.users set ${change} where id=$1`, [userId(2)]);
        await db.exec("set role service_role");
        assert.equal((await rpc()).rows[0].value.current["movie:1"], 2);
        await db.exec("reset role");
        await db.query("update auth.users set raw_app_meta_data=$2::jsonb,deleted_at=null,banned_until=null where id=$1", [userId(2), JSON.stringify({ novi_access: true, novi_server_id: "home" })]);
      }
    });
    await t.test("SQL aggregation includes more than the REST row limit and exposes only title counts", async () => {
      await db.query(`insert into novi_playback_progress(user_id,progress_key,record,watched_at)
        select $1::uuid,'movie:'||n,jsonb_build_object('key','movie:'||n,'tvdbId',n,'mediaType','movie','name','Bulk','positionSeconds',20,'durationSeconds',100,'completed',false,'watchedAt',$2::text),$2::timestamptz
        from generate_series(1000,2000) n`, [userId(1), daysAgo(1)]);
      await db.exec("set role service_role");
      const result = (await rpc()).rows[0].value;
      assert.equal(Object.keys(result.current).length, 1004);
      assert.equal(result.current["movie:2000"], 1);
      assert.deepEqual(Object.keys(result).sort(), ["current", "previous"]);
      assert.doesNotMatch(JSON.stringify(result), /user_id|email|record|Example|watch\//);
    });
    await t.test("browser roles cannot invoke the cross-account aggregate or choose another household", async () => {
      for (const role of ["anon", "authenticated"]) {
        await db.exec("reset role"); await db.exec(`set role ${role}`);
        await assert.rejects(rpc(), /permission denied/);
      }
      await db.exec("reset role");
    });
    await t.test("outages and malformed responses drop the optional signal without reading stale SQLite", async () => {
      for (failure of ["http", "network", "shape"]) assert.deepEqual(await householdPlays(local, NOW), { current: {}, previous: {} });
      failure = null; delete process.env.SUPABASE_SECRET_KEY;
      assert.deepEqual(await householdPlays(local, NOW), { current: {}, previous: {} });
    });
  } finally {
    globalThis.fetch = oldFetch;
    for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await db.close();
  }
});
