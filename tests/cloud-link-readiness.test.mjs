import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { TorBoxClient } from "../modules/torbox/client.ts";
import { directLinkRefreshSeconds, TORBOX_SOURCE_TTL_MS } from "../modules/torbox/link-lifetime.ts";
import { assertSafeIndexerUrl, assertCloudIndexerUrl, assertStoredIndexerUrl } from "../modules/indexers/network-policy.ts";
import { indexerCloudPreflight } from "../modules/deployment/provider-preflight.ts";
import { claimDirectRenewal } from "../modules/playback/direct-renewal.ts";

async function environment(run) {
  const values = { NOVI_DEPLOYMENT_MODE: "local", TORBOX_API_KEY: "fixture-account-one", SUPABASE_URL: "https://readiness.example.test", SUPABASE_SECRET_KEY: "fixture", NOVI_SERVER_ID: "home" };
  const saved = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]])), fetcher = globalThis.fetch, clock = Date.now;
  Object.assign(process.env, values);
  try { await run(); } finally { globalThis.fetch = fetcher; Date.now = clock; for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; }
}

test("link caches isolate accounts, servers and playback sessions, expire safely, and tolerate cold instances", () => environment(async () => {
  let issued = 0, now = Date.now(); Date.now = () => now;
  globalThis.fetch = async input => {
    const url = new URL(input);
    assert.equal(url.origin, "https://api.torbox.app", "must not fetch media");
    if (url.pathname.endsWith("/mylist")) return Response.json({ success: true, data: [{ id: 7, name: "Example", download_finished: true, files: [{ id: 0, name: "Example.mp4", mimetype: "video/mp4" }] }] });
    assert.ok(url.pathname.endsWith("/requestdl")); issued++;
    return Response.json({ success: true, data: `https://cdn.example/file-${issued}.mp4?signature=opaque` });
  };
  const warm = await import(`../modules/torbox/stream-guard.ts?warm=${crypto.randomUUID()}`);
  const [first, coalesced] = await Promise.all([warm.getGuardedTorBoxSource(7, 0, { consumer: "session-a" }), warm.getGuardedTorBoxSource(7, 0, { consumer: "session-a" })]);
  assert.equal(issued, 1); assert.equal(first.url.href, coalesced.url.href);
  const other = await warm.getGuardedTorBoxSource(7, 0, { consumer: "session-b" }); assert.notEqual(other.url.href, first.url.href);
  const cold = await import(`../modules/torbox/stream-guard.ts?cold=${crypto.randomUUID()}`);
  assert.notEqual((await cold.getGuardedTorBoxSource(7, 0, { consumer: "session-a" })).url.href, first.url.href);
  process.env.TORBOX_API_KEY = "fixture-account-two";
  assert.notEqual((await warm.getGuardedTorBoxSource(7, 0, { consumer: "session-a" })).url.href, first.url.href);
  process.env.NOVI_SERVER_ID = "preview";
  const preview = await warm.getGuardedTorBoxSource(7, 0, { consumer: "session-a" });
  now += TORBOX_SOURCE_TTL_MS + 1;
  assert.notEqual((await warm.getGuardedTorBoxSource(7, 0, { consumer: "session-a" })).url.href, preview.url.href);
  const before = issued;
  await warm.getGuardedTorBoxSource(7, 0, { consumer: "session-a", refresh: true }); assert.equal(issued, before + 1);
  assert.equal(directLinkRefreshSeconds(first.expiresAt, first.expiresAt - 360_000), 60);
  assert.equal(directLinkRefreshSeconds(first.expiresAt, first.expiresAt + 1), 1);
}));

test("credential rotation during issuance fails closed and provider errors never echo credentials", () => environment(async () => {
  const client = new TorBoxClient(async input => {
    const url = new URL(input);
    if (url.pathname.endsWith("/mylist")) {
      process.env.TORBOX_API_KEY = "fixture-account-two";
      return Response.json({ success: true, data: [{ id: 1, name: "Example", download_finished: true, files: [{ id: 0, name: "Example.mp4" }] }] });
    }
    assert.equal(url.searchParams.get("token"), "fixture-account-one");
    return Response.json({ success: true, data: "https://cdn.example/file" });
  });
  await assert.rejects(client.getStreamSource(1, 0), error => error.code === "torbox_configuration_changed");
  const failed = new TorBoxClient(async () => Response.json({ success: false, detail: "fixture-account-two https://private.example/signed?token=secret" }, { status: 500 }));
  await assert.rejects(failed.health(), error => !/fixture-account|https:|token=/.test(error.message));
}));

test("cloud blocks local indexers regardless of saved permission while preserving local connectors and public hosts", () => environment(async () => {
  for (const url of ["http://127.0.0.1:9117/api", "https://10.0.0.1/api", "https://[fd00::1]/api", "https://[fe80::1]/api", "https://[::ffff:127.0.0.1]/api", "https://indexer.local./api", "https://100.64.0.1/api", "https://indexer/api"]) {
    assert.doesNotThrow(() => assertStoredIndexerUrl(url, true));
    assert.doesNotThrow(() => assertSafeIndexerUrl(url, true));
    assert.throws(() => assertCloudIndexerUrl(url));
    process.env.NOVI_DEPLOYMENT_MODE = "cloud";
    assert.throws(() => assertSafeIndexerUrl(url, true));
    process.env.NOVI_DEPLOYMENT_MODE = "local";
  }
  for (const url of ["https://feed.example.net/api", "https://fcdn.example.net/api", "https://[2606:4700::1]/api"]) assert.doesNotThrow(() => assertCloudIndexerUrl(url));
}));

test("caps preflight is explicit, bounded, read-only and redacts provider responses and keys", () => environment(async () => {
  const input = { id: "fixture", enabled: true, baseUrl: "https://indexer.example/api?format=xml", apiKey: "never-report-secret", allowPrivateAddress: false };
  let calls = 0;
  const fetcher = async (url, init) => { calls++; assert.equal(url.searchParams.get("t"), "caps"); assert.equal(url.searchParams.get("apikey"), input.apiKey); assert.equal(init.method, "GET"); assert.equal(init.redirect, "manual"); return Response.json({ private: input.apiKey }); };
  assert.equal((await indexerCloudPreflight([input], false, fetcher))[0].state, "not_probed"); assert.equal(calls, 0);
  assert.equal((await indexerCloudPreflight([{ ...input, baseUrl: "http://localhost/api" }], true, fetcher))[0].state, "local_only_or_unsafe"); assert.equal(calls, 0);
  const results = await indexerCloudPreflight(Array.from({ length: 20 }, () => input), true, fetcher);
  assert.equal(calls, 10); assert.ok(results.every(row => row.state === "invalid_caps")); assert.ok(!JSON.stringify(results).includes(input.apiKey));
  const valid = await indexerCloudPreflight([input], true, async () => new Response('<caps><server title="private"/></caps>'));
  assert.equal(valid[0].state, "reachable");
  const oversized = await indexerCloudPreflight([input], true, async () => new Response("x".repeat(70_000))); assert.equal(oversized[0].state, "unreachable");
}));

test("cloud renewal admission is atomic across isolates and denies foreign, ended and non-direct sessions", () => environment(async () => {
  process.env.NOVI_DEPLOYMENT_MODE = "cloud";
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create table novi_playback_sessions(server_id text,id text,user_id text,state text,plan_signature text,primary key(server_id,id)); grant select,update on novi_playback_sessions to service_role;");
    const migration = await readFile(new URL("../supabase/migrations/202610240002_direct_link_renewal.sql", import.meta.url), "utf8"); await db.exec(migration); await db.exec(migration);
    await db.exec("insert into novi_playback_sessions values('home','session','alice','playing','torbox-direct:session'),('other','session','alice','playing','torbox-direct:session'); set role service_role;");
    let calls = 0;
    globalThis.fetch = async (input, init) => {
      assert.ok(new URL(input).pathname.endsWith("/novi_claim_direct_renewal")); calls++;
      const body = JSON.parse(init.body);
      const { rows } = await db.query("select novi_claim_direct_renewal($1,$2,$3) result", [body.p_server_id, body.p_user_id, body.p_session_id]);
      return Response.json(rows[0].result);
    };
    const cold = await import(`../modules/playback/direct-renewal.ts?cold=${crypto.randomUUID()}`);
    const results = await Promise.all([claimDirectRenewal("alice", "session"), cold.claimDirectRenewal("alice", "session")]);
    assert.deepEqual(results.map(result => result.state).sort(), ["allowed", "limited"]);
    assert.equal((await claimDirectRenewal("bob", "session")).state, "unavailable");
    await db.exec("update novi_playback_sessions set direct_renewal_at=now()-interval '11 seconds' where server_id='home'");
    assert.equal((await cold.claimDirectRenewal("alice", "session")).state, "allowed");
    await db.exec("update novi_playback_sessions set state='stopped' where server_id='home'");
    assert.equal((await claimDirectRenewal("alice", "session")).state, "unavailable");
    process.env.NOVI_SERVER_ID = "other";
    await db.exec("update novi_playback_sessions set plan_signature='novi:relay' where server_id='other'");
    assert.equal((await claimDirectRenewal("alice", "session")).state, "unavailable");
    globalThis.fetch = async () => Response.json({ message: "private failure" }, { status: 503 });
    await assert.rejects(claimDirectRenewal("alice", "session"), error => error.status === 503 && !error.message.includes("private failure"));
    assert.equal(calls, 6);
    await db.exec("reset role; set role anon"); await assert.rejects(db.query("select novi_claim_direct_renewal('home','alice','session')"), /permission denied/);
  } finally { await db.close(); }
}));
