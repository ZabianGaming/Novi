import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

const account = "a".repeat(64), other = "b".repeat(64);
const profile = { preset: "balanced", gbPerHour: 1 };

test("pack requests record attempts and claim only seasons worth another try", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls");
    const sql = await readFile(new URL("../supabase/migrations/202612210001_pack_requests.sql", import.meta.url), "utf8");
    await db.exec(sql); await db.exec(sql);
    await db.exec("set role service_role");
    const record = (tvdb, season, scope = account) => db.query("select novi_record_pack_request('prod',$1,$2,$3,$4)", [scope, tvdb, season, JSON.stringify(profile)]);
    const finish = (tvdb, season, outcome, tier, ended) => db.query("select novi_finish_pack_request('prod',$1,$2,$3,$4,$5,$6)", [account, tvdb, season, outcome, tier, ended]);
    const age = (tvdb, season, requested, finished) => db.exec(`update novi_pack_requests set requested_at = now() - interval '${requested}', finished_at = ${finished ? `now() - interval '${finished}'` : "finished_at"} where tvdb_id = ${tvdb} and season = ${season}`);
    const claim = async (limit = 50) => (await db.query("select * from novi_claim_due_pack_requests('prod',$1,$2)", [account, limit])).rows.map(row => `${row.tvdb_id}:${row.season}`).sort();

    // 1 never finished; 2 no pack, airing; 3 partial pack, airing; 4 whole series (settled);
    // 5 ended and covered (settled); 6 ended, no pack (monthly); 7 airing and covered (weekly);
    // 8 changed account; 9 too recent; 10 another TorBox account.
    for (const tvdb of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await record(tvdb, 1);
    await record(10, 1, other);
    await finish(2, 1, "no-pack", null, false); await finish(3, 1, "adopted", "partial", false);
    await finish(4, 1, "adopted", "series", true); await finish(5, 1, "already-covered", null, true);
    await finish(6, 1, "no-pack", null, true); await finish(7, 1, "already-covered", null, false);
    await finish(8, 1, "account-changed", null, null); await finish(9, 1, "no-pack", null, false);
    for (const tvdb of [1, 2, 3, 4, 5, 6, 7, 8]) await age(tvdb, 1, "8 days", tvdb === 1 ? null : "8 days");
    await age(9, 1, "2 days", "2 days");
    await db.exec("update novi_pack_requests set requested_at = now() - interval '8 days', finished_at = now() - interval '8 days' where tvdb_id = 10");

    assert.deepEqual(await claim(), ["1:1", "2:1", "3:1", "7:1"], "ended shows wait a month; settled, changed-account, recent and other-account rows are skipped");
    assert.deepEqual(await claim(), [], "claimed rows are not claimed again the same night");
    await age(6, 1, "31 days", "31 days");
    assert.deepEqual(await claim(), ["6:1"]);

    // A new attempt clears the old outcome; the limit bounds a batch.
    await record(4, 1);
    const row = (await db.query("select outcome, tier, finished_at from novi_pack_requests where tvdb_id = 4")).rows[0];
    assert.deepEqual([row.outcome, row.tier, row.finished_at], [null, null, null]);
    for (const tvdb of [20, 21, 22]) { await record(tvdb, 2); await age(tvdb, 2, "2 days", null); }
    assert.equal((await claim(2)).length, 2);

    // Idle records are forgotten.
    await age(21, 2, "200 days", null); await age(22, 2, "200 days", null);
    await claim();
    assert.equal((await db.query("select count(*)::int n from novi_pack_requests where tvdb_id in (21, 22)")).rows[0].n, 0);

    await assert.rejects(db.query("insert into novi_pack_requests(server_id, account_scope, tvdb_id, season, profile) values ('prod', 'nope', 1, 1, '{}')"), /check/);
    await db.exec("reset role; set role authenticated");
    await assert.rejects(db.query("select * from novi_pack_requests"), /permission denied/);
    await assert.rejects(db.query("select novi_claim_due_pack_requests('prod', $1, 5)", [account]), /permission denied/);
  } finally { await db.close(); }
});
