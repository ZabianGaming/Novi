import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { publishRows, resolvePublishServer } from "../scripts/torrent-curation-publish.mjs";

const day = "2026-11-07";
const hash = digit => digit.repeat(40);
const release = (digit, extra) => ({
  media_type: "series", tvdb_id: 1, scope: 10001, coverage: [10001], preset: "balanced",
  hash: hash(digit), magnet: "magnet:?xt=urn:btih:" + hash(digit), title: "Fixture",
  score: 200, observed_at: day, ...extra,
});

test("curation publishes atomically, deduplicates magnets, and upgrades only covered scopes", async () => {
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    const migration = await readFile(new URL("../supabase/migrations/202611070001_torrent_curation.sql", import.meta.url), "utf8");
    await db.exec(migration);
    await db.exec(migration);
    await db.exec("set role service_role");
    const publish = async (picks, replace = false, server = "home") => (await db.query(
      "select public.novi_publish_curated_torrents($1,$2,$3) as count", [server, JSON.stringify(picks), replace],
    )).rows[0].count;
    const lookup = async (episode, preset = "balanced", server = "home") => (await db.query(
      "select hash from public.novi_lookup_curated_torrent($1,'series',1,$2,$3)", [server, episode, preset],
    )).rows[0]?.hash;
    const episode = release("a");
    const later = release("b", { scope: 20001, coverage: [20001] });
    assert.equal(await publish([episode, later]), 2);
    assert.equal(await publish([episode, later]), 0);
    assert.equal(await lookup(10001, "balanced", "away"), undefined);
    const season = release("c", { scope: 10000, coverage: [10001, 10002], score: 180 });
    assert.equal(await publish([season]), 1);
    assert.equal(await lookup(10002), hash("c"));
    assert.equal(await lookup(20001), hash("b"));
    assert.equal(await lookup(20002), undefined);
    const show = release("d", { scope: 0, coverage: [10001, 10002, 20001], score: 150 });
    assert.equal(await publish([show]), 1);
    assert.equal(await lookup(20001), hash("d"));
    assert.equal((await db.query("select hash from public.novi_curated_torrents")).rows.length, 1);
    const cinema = release("e", { scope: 0, coverage: show.coverage, preset: "cinema" });
    assert.equal(await publish([cinema]), 0);
    assert.equal(await lookup(10001, "cinema"), undefined);
    assert.equal(await publish([cinema], true), 1);
    assert.equal(await lookup(10001, "cinema"), hash("e"));
    assert.equal(await lookup(10001), undefined);
    await assert.rejects(publish([release("e", { tvdb_id: 2 }), release("f", { coverage: [20001] })]), /Invalid episode coverage/);
    assert.equal((await db.query("select hash from public.novi_curated_torrents")).rows.length, 1);
    const movie = { ...release("f"), scope: "movie", size: 1417339207.68, collectionMembers: [7, 8] };
    const rows = publishRows({ media_type: "movie", tvdb_id: 7 }, { selections: [movie] }, { preset: "balanced", asOf: day });
    assert.equal(await publish(rows), 2);
    assert.equal(Number((await db.query("select size from public.novi_curated_torrents where hash = $1", [movie.hash])).rows[0].size), 1417339208);
    assert.equal((await db.query("select hash from public.novi_curated_torrents")).rows.length, 2);
    await db.exec("reset role; set role authenticated;");
    await assert.rejects(lookup(10001), /permission denied/);
    await assert.rejects(publish([episode]), /permission denied/);
  } finally { await db.close(); }
});

test("publish expands a movie collection and skips legacy TV picks without coordinates", () => {
  const pick = { ...release("a"), size: 2000, scope: "movie", collectionMembers: [9, 10, 9] };
  const run = { preset: "balanced", asOf: day };
  const result = { selections: [pick] };
  assert.deepEqual(publishRows({ media_type: "movie", tvdb_id: 9 }, result, run).map(row => row.tvdb_id), [9, 10]);
  assert.deepEqual(publishRows({ media_type: "series", tvdb_id: 9 }, { selections: [{ ...pick, coverage: undefined }] }, run), []);
});

test("publishing targets are explicit and distinct even when the local server ID points to production", () => {
  const url = "https://example.supabase.co";
  const profile = { SUPABASE_URL: url, NOVI_SERVER_ID: "preview", NOVI_PRODUCTION_SERVER_ID: "production" };
  const environment = { NOVI_SERVER_ID: "production" };
  assert.equal(resolvePublishServer("dev", url, environment, profile), "preview");
  assert.equal(resolvePublishServer("production", url, environment, profile), "production");
  assert.throws(() => resolvePublishServer(undefined, url, environment, profile), /Choose --target/);
  assert.throws(() => resolvePublishServer("dev", "https://other.supabase.co", environment, profile), /does not match/);
  assert.throws(() => resolvePublishServer("dev", url, { ...environment, NOVI_CURATION_DEV_SERVER_ID: "other" }, profile), /conflict/);
  assert.throws(() => resolvePublishServer("dev", url, { NOVI_CURATION_DEV_SERVER_ID: "same", NOVI_PRODUCTION_SERVER_ID: "same" }), /distinct/);
  assert.equal(resolvePublishServer("dev", url, { NOVI_CURATION_DEV_SERVER_ID: "dev", NOVI_PRODUCTION_SERVER_ID: "production" }), "dev");
});
