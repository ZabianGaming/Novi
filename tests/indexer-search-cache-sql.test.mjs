import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";

test("shared search cache atomically claims, fences, retains stale results, scopes cooldowns and bounds production expiry", async () => {
 const db = freshPGlite(), p = "a".repeat(64), q = "b".repeat(64), other = "c".repeat(64), rows = [{ title: "Known release" }];
 try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls");
  const sql = await readFile(new URL("../supabase/migrations/202611170001_indexer_search_cache.sql", import.meta.url), "utf8");
  const recovery = await readFile(new URL("../supabase/migrations/202612050003_indexer_rate_limit_recovery.sql", import.meta.url), "utf8");
  await db.exec(sql); await db.exec(sql); await db.exec(recovery); await db.exec(recovery); await db.exec("set role service_role");
  const claim = async (query = q, force = false, server = "preview") => (await db.query("select novi_claim_indexer_search($1,$2,$3,$4) result", [server, p, query, force])).rows[0].result;
  const finish = (token, results, status = null, retry = null, query = q, server = "preview", prune = false) => db.query("select novi_finish_indexer_search($1,$2,$3,$4,$5,$6,$7,$8) result", [server, p, query, token, results, status, retry, prune]);
  const owner = await claim(); assert.equal(owner.state, "fetch");
  assert.equal((await claim()).state, "busy"); assert.equal((await claim(other)).state, "busy", "provider lease also prevents concurrent distinct queries");
  assert.equal((await claim(q, false, "production")).state, "fetch");
  await finish(owner.token, rows); assert.equal((await claim()).state, "hit"); assert.equal((await claim(q, true)).state, "hit");
  await db.exec("update novi_indexer_search_cache set checked_at=now()-interval '31 minutes' where server_id='preview'");
  const limited = await claim(); assert.equal(limited.state, "fetch");
  const before = Date.now(); await finish(limited.token, null, 429, 900_000);
  const blocked = await claim(other, true); assert.equal(blocked.state, "cooldown"); assert.ok(blocked.retryAt >= before + 899_000);
  const stale = await claim(q, true); assert.deepEqual(stale.entry.results, rows);
  await db.exec("update novi_indexer_search_providers set cooldown_until=now()-interval '1 second'; update novi_indexer_search_cache set retry_until=now()-interval '1 second'");
  const next = await claim(); await finish(next.token, null, 429);
  const doubled = (await claim(other)).retryAt - Date.now();
  assert.ok(doubled >= 119_000 && doubled <= 121_000, "default backoff doubles a one-minute base after a second 429");
  await db.exec("update novi_indexer_search_providers set cooldown_until=now()-interval '31 minutes'; update novi_indexer_search_cache set retry_until=now()-interval '1 second'");
  const later = await claim(); await finish(later.token, null, 429);
  const restarted = (await claim(other)).retryAt - Date.now();
  assert.ok(restarted >= 59_000 && restarted <= 61_000, "a refusal long after the last cooldown starts the backoff over");
  await db.exec("update novi_indexer_search_providers set cooldown_until=now()-interval '1 second'; update novi_indexer_search_cache set retry_until=now()-interval '1 second'");
  const capped = await claim(); await finish(capped.token, null, 429, 5 * 3_600_000);
  const cappedWait = (await claim(other)).retryAt - Date.now();
  assert.ok(cappedWait >= 3_599_000 && cappedWait <= 3_601_000, "Retry-After is capped at one hour");
  await db.exec("update novi_indexer_search_providers set cooldown_until=now()-interval '1 second'; update novi_indexer_search_cache set retry_until=now()-interval '1 second'");
  for (let i = 0; i < 6; i++) {
    const owner = await claim(); await finish(owner.token, null, 429);
    await db.exec("update novi_indexer_search_providers set cooldown_until=now()-interval '1 second'; update novi_indexer_search_cache set retry_until=now()-interval '1 second'");
  }
  const ceiling = await claim(); await finish(ceiling.token, null, 429);
  const ceilingWait = (await claim(other)).retryAt - Date.now();
  assert.ok(ceilingWait >= 899_000 && ceilingWait <= 901_000, "repeated refusals stop doubling at 15 minutes");
  await db.exec("update novi_indexer_search_providers set cooldown_until=now()-interval '1 second'; update novi_indexer_search_cache set retry_until=now()-interval '1 second'");
  const expired = await claim();
  await db.exec("update novi_indexer_search_providers set lease_until=now()-interval '1 second'");
  const replacement = await claim(); assert.notEqual(replacement.token, expired.token);
  await finish(replacement.token, rows); await finish(expired.token, []); await finish(null, []);
  assert.deepEqual((await claim()).entry.results, rows, "late or null-token completions cannot overwrite the winner");
  const failure = await claim(other); await finish(failure.token, null, 503, null, other);
  assert.equal((await claim(other)).state, "backoff"); assert.equal((await claim(other)).entry, null, "failure is not a cached zero-result success");
  const zeroQuery = "d".repeat(64);
  const zero = await claim(zeroQuery); await finish(zero.token, [], null, null, zeroQuery);
  await db.query("update novi_indexer_search_cache set checked_at=now()-interval '4 minutes' where query_key=$1", [zeroQuery]);
  assert.equal((await claim(zeroQuery)).state, "fetch", "empty success expires before a positive result");
  for (let i = 1; i <= 25; i++) await db.query("insert into novi_indexer_search_cache(server_id,provider_key,query_key,results,checked_at) values('prune-home',$1,$2,'[]',now()-interval '2 days')", [other, String(i).padStart(64, "0")]);
  const previewOwner = await claim(q, false, "prune-home"); await finish(previewOwner.token, rows, null, null, q, "prune-home", false);
  assert.equal((await db.query("select count(*)::int n from novi_indexer_search_cache where server_id='prune-home' and provider_key=$1", [other])).rows[0].n, 25);
  await db.exec("update novi_indexer_search_cache set checked_at=now()-interval '2 minutes' where server_id='prune-home' and provider_key='" + p + "'");
  const productionOwner = await claim(q, true, "prune-home"); await finish(productionOwner.token, rows, null, null, q, "prune-home", true);
  assert.equal((await db.query("select count(*)::int n from novi_indexer_search_cache where server_id='prune-home' and provider_key=$1", [other])).rows[0].n, 5);
  assert.deepEqual((await claim()).entry.results, rows, "expiry never crosses server scope");
  await db.exec("reset role; set role authenticated");
  await assert.rejects(claim(), /permission denied/);
  await assert.rejects(db.query("select * from novi_indexer_search_cache"), /permission denied/);
 } finally { await db.close(); }
});
