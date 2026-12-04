import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { registerDevice, getDevice, listDevices, revokeDevice, deviceConnectionCounts, DeviceRevokedError } from "../modules/devices/registration.ts";
import { D1PlaybackSessionRepository, InvalidSessionTransitionError } from "../modules/playback/session-repository.ts";
import { cloudPlaybackEnabled, PlaybackStorageError } from "../modules/playback/cloud-session-store.ts";

test("cloud devices and playback enforce server/account scope, revocation and atomic lifecycle authority", async (t) => {
  const keys = ["NOVI_PLAYBACK_STORE", "NOVI_SOURCE_STORE", "NOVI_CATALOG_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
  const originals = Object.fromEntries(keys.map((key) => [key, process.env[key]])); const originalFetch = globalThis.fetch;
  Object.assign(process.env, { NOVI_PLAYBACK_STORE: "supabase", NOVI_SOURCE_STORE: "supabase", NOVI_CATALOG_STORE: "supabase", SUPABASE_URL: "https://playback.example.test", SUPABASE_SECRET_KEY: "service-test-key", NOVI_SERVER_ID: "home" });
  const pg = freshPGlite(); let failCloud = false;
  const local = undefined; // Cloud devices and direct sessions must work with no SQLite binding.
  const repo = new D1PlaybackSessionRepository(local);
  const scalar = async (sql, args = []) => (await pg.query(sql, args)).rows[0]?.value;
  const rpcNames = ["novi_register_device", "novi_revoke_device", "novi_create_playback_session", "novi_get_playback_session", "novi_mutate_playback_session", "novi_list_playback_sessions", "novi_expire_playback_sessions", "novi_active_playback_count", "novi_device_connection_counts", "novi_claim_next_intro_retry"];
  const rpc = async (name, body) => {
    assert.ok(rpcNames.includes(name));
    const entries = Object.entries(body); const args = entries.map(([, value]) => value !== null && typeof value === "object" ? JSON.stringify(value) : value);
    const params = entries.map(([key], index) => { assert.match(key, /^p_[a-z_]+$/); return `${key} => $${index + 1}`; }).join(",");
    return scalar(`select public.${name}(${params}) as value`, args);
  };
  const device = (id = "device") => ({ id, name: "TV", client: "browser", clientVersion: "1", platform: "test" });
  const plan = { id: "plan", method: "direct-play", sourceId: "source", deviceProfileId: "device", signature: "sig" };
  const create = (id, userId = "alice", extra = {}) => repo.create({ id, userId, deviceId: "device", itemId: "item", sourceId: "source", plan, positionSeconds: 0, ...extra });
  try {
    await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const name of ["202610170002_catalog.sql", "202610170003_sources.sql", "202610170006_playback_sessions.sql"]) await pg.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
    await pg.exec(await readFile(new URL("../supabase/migrations/202610170006_playback_sessions.sql", import.meta.url), "utf8"));
    const retryMigration = await readFile(new URL("../supabase/migrations/202611290001_next_episode_intro_retry.sql", import.meta.url), "utf8");
    await pg.exec(retryMigration);
    await pg.exec(retryMigration);
    await pg.exec("set role service_role");
    for (const server of ["home", "away"]) {
      await pg.query("select novi_upsert_catalog($1,$2::jsonb,'[]'::jsonb)", [server, JSON.stringify(["item", "other"].map((id) => ({ id, kind: "movie", preferred_title: id, sort_title: id, state: "active" })))]);
      await pg.query("select novi_upsert_sources($1,$2::jsonb,null)", [server, JSON.stringify([{ id: "source", item_id: "item", provider: "torbox", provider_key: "1:2", protocol: "https", display_name: "Video", fingerprint: "f" }])]);
    }
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init); const url = new URL(request.url);
      assert.equal(url.origin, "https://playback.example.test"); assert.equal(request.headers.get("apikey"), "service-test-key");
      if (failCloud) return Response.json({ message: "private-provider-error" }, { status: 400 });
      try {
        const name = url.pathname.split("/").at(-1);
        if (url.pathname.includes("/rpc/")) return Response.json(await rpc(name, await request.json()));
        assert.equal(name, "novi_devices"); const args = []; const conditions = [];
        assert.ok(["eq.home", "eq.away"].includes(url.searchParams.get("server_id")));
        for (const [key, value] of url.searchParams) {
          if (["select", "order", "offset", "limit"].includes(key)) continue;
          assert.ok(["server_id", "user_id", "id", "revoked_at"].includes(key));
          if (value === "is.null") conditions.push(`${key} is null`);
          else { assert.ok(value.startsWith("eq.")); args.push(value.slice(3)); conditions.push(`${key}=$${args.length}`); }
        }
        return Response.json((await pg.query(`select * from novi_devices where ${conditions.join(" and ")} order by last_seen_at desc`, args)).rows);
      } catch (error) { return Response.json({ message: error.message }, { status: 400 }); }
    };
    await t.test("provider HLS sessions complete their lifecycle without a local runtime database", async () => {
      await registerDevice(local, "alice", device(), "lan");
      const providerPlan = { ...plan, method: "remux", protocol: "hls-ts", signature: "torbox-direct:provider_hls" };
      const session = await create("provider_hls", "alice", { plan: providerPlan });
      assert.equal(session.plan.method, "remux");
      assert.equal(session.sourceHandleId, null);
      assert.equal(session.transcodeJobId, null);
      assert.equal((await repo.transition("provider_hls", "alice", "ready")).state, "ready");
      assert.equal((await repo.get("provider_hls", "alice")).plan.protocol, "hls-ts");
      assert.equal((await repo.heartbeat("provider_hls", "alice", { sequence: 1, positionSeconds: 12, paused: false })).positionSeconds, 12);
      assert.ok((await repo.listRecent()).some(row => row.id === "provider_hls"));
      assert.ok(await repo.rotateToken("provider_hls", "alice"));
      assert.equal((await repo.transition("provider_hls", "alice", "stopped")).state, "stopped");
      await pg.query("delete from novi_playback_sessions where id=$1", ["provider_hls"]);
    });
    await t.test("device registration and sessions never require local identities; account and server scope isolate identical IDs", async () => {
      await registerDevice(local, "alice", device(), "lan"); await registerDevice(local, "bob", device(), "public");
      assert.equal((await getDevice(local, "alice", "device")).userId, "alice");
      assert.equal((await listDevices(local, "alice")).length, 1); assert.deepEqual(await deviceConnectionCounts(local), { lan: 1, public: 1 });
      assert.equal((await create("one")).state, "created"); assert.equal(await repo.get("one", "bob"), null);
      assert.equal(await repo.transition("one", "bob", "ready"), null); assert.equal(await repo.rotateToken("one", "bob"), null);
      process.env.NOVI_SERVER_ID = "away";
      assert.equal(await repo.get("one"), null); assert.equal(await getDevice(local, "alice", "device"), null);
      await registerDevice(local, "alice", device(), "public"); await create("one");
      assert.equal((await repo.get("one")).userId, "alice");
      process.env.NOVI_SERVER_ID = "home";
      assert.equal(await repo.activeCount(), 1); assert.equal((await listDevices(local)).length, 2);
      await assert.rejects(create("wrong-item", "alice", { itemId: "other" }), PlaybackStorageError);
      await assert.rejects(create("wrong-plan", "alice", { plan: { ...plan, sourceId: "wrong" } }), PlaybackStorageError);
      for (const field of ["sourceId", "deviceProfileId", "method", "signature"]) {
        const malformed = { ...plan }; delete malformed[field];
        await assert.rejects(create(`missing-${field}`, "alice", { plan: malformed }), PlaybackStorageError);
        await assert.rejects(create(`null-${field}`, "alice", { plan: { ...plan, [field]: null } }), PlaybackStorageError);
      }
      assert.equal(await create("no-device", "missing-account"), null);
    });
    await t.test("heartbeat sequence allows rewinds and every transition fences terminal states and token revisions", async () => {
      await assert.rejects(repo.transition("one", "alice", "playing"), InvalidSessionTransitionError);
      await repo.transition("one", "alice", "ready");
      await repo.heartbeat("one", "alice", { sequence: 1, positionSeconds: 100, paused: false });
      assert.equal((await repo.heartbeat("one", "alice", { sequence: 2, positionSeconds: 5, paused: true })).positionSeconds, 5);
      const stale = await repo.heartbeat("one", "alice", { sequence: 1, positionSeconds: 200, paused: false });
      assert.equal(stale.clientSequence, 2); assert.equal(stale.state, "paused");
      assert.equal((await repo.rotateToken("one", "alice")).tokenRevision, 2);
      await Promise.all([repo.transition("one", "alice", "stopped"), repo.heartbeat("one", "alice", { sequence: 3, positionSeconds: 6, paused: false })]);
      assert.equal((await repo.get("one")).state, "stopped");
      assert.equal((await repo.heartbeat("one", "alice", { sequence: 4, positionSeconds: 7, paused: false })).state, "stopped");
      assert.equal(await repo.rotateToken("one", "alice"), null);
      await assert.rejects(repo.transition("one", "alice", "ready"), InvalidSessionTransitionError);
    });
    await t.test("heartbeats surface only a due owned retry and concurrent claims consume it once", async () => {
      const id = "intro-retry";
      await create(id);
      await repo.transition(id, "alice", "ready");
      const task = { itemId: "item_series_tvdb_42_s1_e2", sourceId: "source_torbox_1_2", account: "a".repeat(64), durationMs: 3_200_000 };
      const setDue = (at) => pg.query("update novi_playback_sessions set next_intro_retry_at=$1, next_intro_retry=$2 where server_id='home' and id=$3",
        [at, JSON.stringify(task), id]);
      const claim = (server = "home", owner = "alice") => rpc("novi_claim_next_intro_retry", { p_server_id: server, p_id: id, p_user_id: owner });
      const due = [];
      const beat = (sequence, paused) => repo.heartbeat(id, "alice", { sequence, positionSeconds: 5, paused }, (...args) => due.push(args));
      await setDue("2099-01-01");
      await beat(1, false);
      assert.equal(await claim(), null);
      await setDue("2000-01-01");
      await beat(2, true);
      assert.equal(await claim(), null);
      assert.deepEqual(due, []);
      const session = await beat(3, false);
      assert.deepEqual(due, [[id, "alice"]]);
      assert.doesNotMatch(JSON.stringify(session), /next_intro_retry|source_torbox_1_2/);
      assert.equal(await claim("away"), null);
      assert.equal(await claim("home", "bob"), null);
      assert.deepEqual(await Promise.all([claim(), claim()]), [task, null]);
      await beat(4, false);
      assert.equal(due.length, 1);
      await pg.query("delete from novi_playback_sessions where id=$1", [id]);
    });
    await t.test("expiry returns only actually expired sessions and renewed heartbeats survive the stale selection", async () => {
      await create("stale"); await create("renewed"); await repo.transition("renewed", "alice", "ready");
      await pg.exec("update novi_playback_sessions set last_heartbeat_at='2000-01-01' where server_id='home' and id in ('stale','renewed')");
      assert.deepEqual((await repo.listStale("2001-01-01")).map((row) => row.id).sort(), ["renewed", "stale"]);
      await repo.heartbeat("renewed", "alice", { sequence: 1, positionSeconds: 1, paused: false });
      assert.deepEqual((await repo.expireStaleSessions("2001-01-01")).map((row) => row.id), ["stale"]);
      assert.equal((await repo.get("renewed")).state, "playing"); assert.equal((await repo.get("stale")).state, "expired");
      assert.equal(await repo.expireStale("2001-01-01"), 0); assert.equal(await repo.activeCount(), 1);
      assert.equal((await repo.listRecent(2)).length, 2);
    });
    await t.test("revocation stops and rotates all active sessions and cannot be undone by registration", async () => {
      const revision = (await repo.get("renewed")).tokenRevision;
      assert.equal(await revokeDevice(local, "bob", "missing"), false);
      assert.equal(await revokeDevice(local, "alice", "device"), true);
      assert.equal(await getDevice(local, "alice", "device"), null); assert.equal(await repo.get("renewed", "alice"), null);
      assert.equal(await repo.rotateToken("renewed", "alice"), null); assert.equal(await create("revoked"), null);
      assert.equal(await repo.heartbeat("renewed", "alice", { sequence: 99, positionSeconds: 100, paused: false }), null);
      assert.equal(await repo.transition("renewed", "alice", "ready"), null);
      await assert.rejects(registerDevice(local, "alice", device()), DeviceRevokedError);
      assert.equal(await getDevice(local, "alice", "device"), null);
      const stopped = await scalar("select to_jsonb(s) as value from novi_playback_sessions s where server_id='home' and id='renewed'");
      assert.equal(stopped.state, "stopped"); assert.equal(stopped.token_revision, revision + 1);
      assert.equal((await getDevice(local, "bob", "device")).userId, "bob");
      process.env.NOVI_SERVER_ID = "away"; assert.equal((await repo.get("one")).state, "created"); process.env.NOVI_SERVER_ID = "home";
    });
    await t.test("configuration and transport failures are safe 503s with no local fallback", async () => {
      failCloud = true;
      for (const operation of [() => repo.get("one"), () => repo.listRecent(), () => repo.listStale("2001-01-01"), () => repo.activeCount(), () => repo.expireStaleSessions("2001-01-01"), () => getDevice(local, "bob", "device"), () => listDevices(local), () => revokeDevice(local, "bob", "device"), () => registerDevice(local, "bob", device()), () => create("outage")]) {
        await assert.rejects(operation(), (error) => error.status === 503 && error.code === "playback_storage_unavailable" && !error.message.includes("private-provider-error"));
      }
      failCloud = false;
      for (const [key, value] of [["NOVI_PLAYBACK_STORE", "invalid"], ["NOVI_SOURCE_STORE", "local"], ["NOVI_CATALOG_STORE", "local"]]) {
        const previous = process.env[key]; process.env[key] = value; assert.throws(cloudPlaybackEnabled, PlaybackStorageError); process.env[key] = previous;
      }
      const secret = process.env.SUPABASE_SECRET_KEY; delete process.env.SUPABASE_SECRET_KEY;
      await assert.rejects(repo.get("one"), PlaybackStorageError); process.env.SUPABASE_SECRET_KEY = secret;
    });
    await t.test("bulk expiry returns every cleanup identity beyond the REST row cap", async () => {
      await pg.query(`insert into novi_playback_sessions(server_id,id,user_id,device_id,item_id,source_id,plan_json,plan_signature,last_heartbeat_at)
        select 'home','bulk-'||n,'bob','device','item','source',$1::jsonb,'sig','2000-01-01'::timestamptz from generate_series(1,1001) n`, [JSON.stringify(plan)]);
      const expired = await repo.expireStaleSessions("2001-01-01");
      assert.equal(expired.length, 1001); assert.equal(new Set(expired.map((row) => row.id)).size, 1001);
      assert.ok(expired.every((row) => row.state === "expired")); assert.equal(await repo.activeCount(), 0);
      assert.equal((await repo.listRecent(10000)).length, 1004);
    });
    await t.test("browser roles cannot read or mutate authority tables or invoke RPCs", async () => {
      for (const role of ["anon", "authenticated"]) {
        await pg.exec("reset role"); await pg.exec(`set role ${role}`);
        for (const table of ["novi_devices", "novi_playback_sessions"]) {
          await assert.rejects(pg.query(`select * from ${table}`), /permission denied/);
          await assert.rejects(pg.query(`delete from ${table}`), /permission denied/);
        }
        const calls = [
          ["novi_register_device", { p_server_id: "home", p_user_id: "alice", p_device: {}, p_connection: "unknown" }],
          ["novi_revoke_device", { p_server_id: "home", p_user_id: "alice", p_device_id: "device" }],
          ["novi_create_playback_session", { p_server_id: "home", p_session: {} }],
          ["novi_get_playback_session", { p_server_id: "home", p_id: "one", p_user_id: null }],
          ["novi_mutate_playback_session", { p_server_id: "home", p_id: "one", p_user_id: "alice", p_action: "rotate", p_input: {} }],
          ["novi_claim_next_intro_retry", { p_server_id: "home", p_id: "one", p_user_id: "alice" }],
          ["novi_list_playback_sessions", { p_server_id: "home", p_stale_before: null, p_limit: 100 }],
          ["novi_expire_playback_sessions", { p_server_id: "home", p_stale_before: "2001-01-01" }],
          ["novi_active_playback_count", { p_server_id: "home" }],
          ["novi_device_connection_counts", { p_server_id: "home" }],
        ];
        for (const [name, body] of calls) await assert.rejects(rpc(name, body), /permission denied/);
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(originals)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await pg.close();
  }
});
