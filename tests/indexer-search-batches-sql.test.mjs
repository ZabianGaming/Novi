import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";

const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");

test("batched search claims and finishes match the per-provider functions in one round trip each", async () => {
 const db = freshPGlite(), a = "a".repeat(64), b = "b".repeat(64), q = "c".repeat(64), rows = [{ title: "Known release" }];
 try {
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls");
  await db.exec(await migration("202611170001_indexer_search_cache.sql"));
  const batches = await migration("202611250001_indexer_search_batches.sql");
  await db.exec(batches); await db.exec(batches);
  await db.exec("set role service_role");
  const claimMany = async claims => (await db.query("select novi_claim_indexer_searches($1,$2) result", ["preview", JSON.stringify(claims)])).rows[0].result;
  const finishMany = async (finishes, prune = false) => (await db.query("select novi_finish_indexer_searches($1,$2,$3) result", ["preview", JSON.stringify(finishes), prune])).rows[0].result;

  const claims = await claimMany([{ provider: a, query: q, force: false }, { provider: b, query: q }, { provider: a, query: "d".repeat(64) }]);
  assert.deepEqual(claims.map(claim => claim.state), ["fetch", "fetch", "busy"], "claims run in order and share provider leases");
  const retries = await finishMany([
   { provider: a, query: q, token: claims[0].token, results: rows, status: null, retryMs: null },
   { provider: b, query: q, token: claims[1].token, results: null, status: 429, retryMs: 900000 },
   { provider: a, query: q, token: "not-a-token", results: [] },
  ]);
  assert.equal(retries.length, 3);
  assert.equal(retries[0], null, "a success has no retry time");
  assert.ok(retries[1] >= Date.now() + 899_000, "a rate limit returns the cooldown");
  assert.equal(retries[2], null, "a malformed token is ignored without failing the batch");
  const after = await claimMany([{ provider: a, query: q }, { provider: b, query: q, force: true }]);
  assert.equal(after[0].state, "hit"); assert.deepEqual(after[0].entry.results, rows);
  assert.equal(after[1].state, "cooldown");
  assert.deepEqual(await claimMany([]), []);
  await assert.rejects(claimMany(Array.from({ length: 33 }, () => ({ provider: a, query: q }))), /Invalid search claims/);
  await assert.rejects(finishMany({}), /Invalid search results/);

  await db.exec("reset role; set role authenticated");
  await assert.rejects(claimMany([{ provider: a, query: q }]), /permission denied/);
 } finally { await db.close(); }
});
