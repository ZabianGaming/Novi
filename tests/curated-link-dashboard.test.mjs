import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

const hash = digit => digit.repeat(40);
const pick = (id, digit, extra = {}) => ({
  media_type: "movie", tvdb_id: id, scope: 0, coverage: [], preset: "balanced",
  hash: hash(digit), magnet: "magnet:?xt=urn:btih:" + hash(digit), title: "Movie Collection",
  size: 1000, score: 100, observed_at: "2026-11-07", ...extra,
});

test("saved links group by hash and replace a movie pack atomically with separate links", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const name of ["202611070001_torrent_curation", "202611070003_curated_link_dashboard", "202611070003_curated_link_dashboard"]) {
      await db.exec(await readFile(new URL("../supabase/migrations/" + name + ".sql", import.meta.url), "utf8"));
    }
    await db.exec("set role service_role");
    const publish = async (rows, server = "home") => (await db.query("select novi_publish_curated_torrents($1,$2) as changed",
      [server, JSON.stringify(rows)])).rows[0].changed;
    const list = async (query = "") => (await db.query("select novi_list_curated_links('home',$1,'all','size-desc',0) as data", [query])).rows[0].data;
    const replace = (snapshot, rows) => db.query("select novi_replace_curated_link('home',$1,$2,$3)",
      [hash("a"), JSON.stringify(snapshot), JSON.stringify(rows)]);
    await publish([pick(1, "a"), pick(2, "a")]);
    await publish([pick(1, "a")], "preview");
    const initial = await list("2");
    assert.equal(initial.total, 1);
    assert.equal(initial.groups[0].members.length, 2);
    assert.equal("magnet" in initial.groups[0], false);
    const { rows: snapshot } = await db.query("select media_type,tvdb_id,scope,coverage,preset,score,observed_at::text from novi_curated_torrent_picks where server_id='home' order by tvdb_id");
    await assert.rejects(replace(snapshot.slice(0, 1), [pick(1, "b")]), /changed during search/);
    await assert.rejects(replace(snapshot, [pick(1, "b"), pick(3, "c")]), /does not cover/);
    assert.equal((await list()).total, 1);
    await replace(snapshot, [pick(1, "b"), pick(2, "c", { size: 2000 })]);
    assert.deepEqual((await list()).groups.map(group => group.hash), [hash("c"), hash("b")]);
    assert.equal(await publish([pick(1, "a", { score: 1000 })]), 0);
    assert.equal((await db.query("select count(*)::integer as count from novi_replaced_curated_torrents where server_id='home'")).rows[0].count, 2);
    assert.equal((await db.query("select hash from novi_curated_torrent_picks where server_id='preview'")).rows[0].hash, hash("a"));
    await db.exec("reset role; set role authenticated");
    await assert.rejects(list(), /permission denied/);
  } finally { await db.close(); }
});

test("deleting a saved magnet removes its group only after the expected coverage matches", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const name of ["202611070001_torrent_curation", "202611070004_delete_curated_link", "202611070004_delete_curated_link"]) {
      await db.exec(await readFile(new URL("../supabase/migrations/" + name + ".sql", import.meta.url), "utf8"));
    }
    await db.exec("set role service_role");
    const publish = (server, rows) => db.query("select novi_publish_curated_torrents($1,$2)", [server, JSON.stringify(rows)]);
    const remove = count => db.query("select novi_delete_curated_link('preview',$1,$2) as removed", [hash("a"), count]);
    await publish("preview", [pick(1, "a"), pick(2, "a"), pick(3, "b")]);
    await publish("production", [pick(1, "a")]);
    await assert.rejects(remove(1), /coverage changed/);
    assert.equal((await remove(2)).rows[0].removed, 2);
    assert.deepEqual((await db.query("select server_id,hash from novi_curated_torrents order by server_id")).rows, [
      { server_id: "preview", hash: hash("b") }, { server_id: "production", hash: hash("a") },
    ]);
    await publish("preview", [pick(1, "a")]);
    await db.exec("reset role; set role authenticated");
    await assert.rejects(remove(1), /permission denied/);
  } finally { await db.close(); }
});
