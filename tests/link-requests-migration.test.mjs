import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

const account = "a".repeat(64);
const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
const userId = number => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const setup = `create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create table auth.users(id uuid primary key, email text, raw_app_meta_data jsonb not null default '{}', raw_user_meta_data jsonb not null default '{}', deleted_at timestamptz, banned_until timestamptz);
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  grant usage on schema auth to anon,authenticated; grant execute on function auth.uid() to anon,authenticated;`;

test("the claim covers Watchlists and own playlists of this server's people, in a bounded order", async () => {
  const db = freshPGlite();
  try {
    await db.exec(setup); await db.exec(await migration("202610130001_personal_data"));
    const sql = await migration("202612270001_link_requests"); await db.exec(sql); await db.exec(sql);
    const cinema = { preset: "cinema", gbPerHour: 4 };
    for (const [number, email, app, user, banned] of [
      [1, "a@x.test", { novi_access: true, novi_server_id: "home" }, { novi_streaming_profile: cinema }],
      [2, "b@x.test", { novi_access: true, novi_server_id: "other", novi_additional_server_ids: ["home"] }, {}],
      [3, "OWNER@x.test", {}, {}],
      [4, "away@x.test", { novi_access: true, novi_server_id: "other" }, {}],
      [5, "revoked@x.test", { novi_access: false, novi_server_id: "home" }, {}],
      [6, "banned@x.test", { novi_access: true, novi_server_id: "home" }, {}, "2999-01-01"],
    ]) await db.query("insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data,banned_until) values($1,$2,$3::jsonb,$4::jsonb,$5)", [userId(number), email, JSON.stringify(app), JSON.stringify(user), banned ?? null]);
    const stamp = days => new Date(Date.now() - days * 86_400_000).toISOString();
    const watch = (user, type, id, days) => { const at = stamp(days); return db.query("insert into novi_watchlist values($1,$2,$3,$4::jsonb,$5)", [userId(user), type, id, JSON.stringify({ mediaType: type, mediaId: id, title: "T", metadata: {}, addedAt: at }), at]); };
    const playlist = async (user, type, id, days) => {
      const list = `playlist_${userId(user)}`, at = stamp(days);
      await db.query("insert into novi_playlists(id,user_id,name) values($1,$2,'Mine') on conflict do nothing", [list, userId(user)]);
      await db.query("insert into novi_playlist_items values($1,$2,$3,$4,$5::jsonb,$6)", [list, userId(user), type, id, JSON.stringify({ mediaType: type, mediaId: id, title: "T", addedAt: at }), at]);
    };
    const progress = (user, id, season, episode, completed, days) => { const at = stamp(days), key = `series:${id}:s${season}:e${episode}`;
      return db.query("insert into novi_playback_progress values($1,$2,$3::jsonb,$4)", [userId(user), key, JSON.stringify({ key, tvdbId: id, mediaType: "series", name: "T", seasonNumber: season, episodeNumber: episode, positionSeconds: 1, durationSeconds: 2, completed, watchedAt: at }), at]); };
    await watch(1, "movie", "10", 1); await playlist(2, "movie", "10", 5); await playlist(2, "movie", "11", 3); await watch(3, "series", "20", 2);
    await watch(1, "series", "21", 4); await playlist(2, "series", "21", 6); await watch(1, "book", "OL1W", 1); await watch(1, "movie", "99999999999", 1);
    for (const user of [4, 5, 6]) await watch(user, "movie", "66", 0);
    // User 3 finished S1E10 last; for show 21, user 1 is on S3E2 and user 2 has not started.
    await progress(3, 20, 1, 9, true, 3); await progress(3, 20, 1, 10, true, 1); await progress(1, 21, 3, 2, false, 1);

    const claim = async (limit = 50) => (await db.query("select * from novi_claim_due_link_requests('home',$1,'owner@x.test',$2)", [account, limit])).rows;
    const brief = rows => rows.map(row => `${row.source}:${row.media_type}:${row.tvdb_id}:${row.season}:${row.episode}`);
    const finish = (type, id, scope, outcome, ended = null) => db.query("select novi_finish_link_request('home',$1,$2,$3,$4,$5,$6)", [account, type, id, scope, outcome, ended]);
    const age = days => db.exec(`update novi_link_requests set requested_at = requested_at - interval '${days} days', finished_at = finished_at - interval '${days} days', next_at = next_at - interval '${days} days', viewer_at = viewer_at - interval '${days} days'`);
    await db.exec("set role service_role");
    const first = await claim(2);
    assert.deepEqual(brief(first), ["list:movie:10:0:0", "list:series:20:1:11"], "newest additions first; other servers, revoked and banned accounts are excluded");
    assert.deepEqual(first[0].profile, cinema, "the newest addition decides the quality");
    assert.deepEqual(brief(await claim()), ["list:movie:11:0:0", "list:series:21:1:1"], "the person furthest behind decides where a show starts");
    assert.deepEqual(await claim(), []);

    await finish("movie", 10, 0, "linked"); await finish("movie", 11, 0, "nothing"); await finish("series", 20, 0, "linked", false); await finish("series", 21, 0, "linked", true);
    await age(1); assert.deepEqual(await claim(), []);
    await age(2.5); assert.deepEqual(brief(await claim()), ["list:series:20:1:11"], "airing shows are checked again after 3 days");
    // Unfinished runs are retried after a day.
    await age(1.5); assert.deepEqual(brief(await claim()), ["list:series:20:1:11"]);
    await finish("series", 20, 0, "busy", false);
    await age(1); assert.deepEqual(brief(await claim()), ["list:series:20:1:11"], "busy sources are tried again the next night");
    await finish("series", 20, 0, "linked", true);
    await db.exec("reset role"); await progress(2, 21, 1, 1, true, 0); await db.exec("set role service_role");
    await age(1); assert.deepEqual(brief(await claim()).sort(), ["list:movie:11:0:0", "list:series:21:1:2"], "someone watched on; a miss is retried weekly");
    await finish("movie", 11, 0, "linked"); await finish("series", 21, 0, "linked", true);

    // A play that hit busy sources goes first, for 14 days, until it is linked.
    const record = (type, id, season, episode) => db.query("select novi_record_link_request('home',$1,$2,$3,$4,$5,$6::jsonb)", [account, type, id, season, episode, JSON.stringify(cinema)]);
    await record("series", 30, 2, 4); await record("movie", 31, 0, 0); await record("movie", 10, 0, 0);
    await finish("series", 30, 20004, "busy"); await finish("movie", 31, 0, "linked"); await finish("movie", 10, 0, "busy");
    await age(1); assert.deepEqual(brief(await claim()), ["playback:series:30:2:4", "list:movie:10:0:0"], "a listed title is not claimed twice");
    await finish("series", 30, 20004, "nothing"); await finish("movie", 10, 0, "linked");
    await age(15); assert.ok(!brief(await claim()).some(row => row.includes(":30:")));
    await age(181); await claim(0); assert.equal((await db.query("select count(*)::int n from novi_link_requests")).rows[0].n, 0, "idle records are forgotten");

    await db.exec("reset role; set role authenticated");
    await assert.rejects(db.query("select * from novi_link_requests"), /permission denied/);
    await assert.rejects(claim(), /permission denied/);
  } finally { await db.close(); }
});

test("a new link replaces a dead one, even from another preset, and never a manual version", async () => {
  const db = freshPGlite();
  try {
    await db.exec(setup);
    for (const name of ["202611070001_torrent_curation", "202611160002_saved_media_versions", "202611160003_saved_media_default_sources", "202611270001_coverage_aware_curation"]) {
      await db.exec(await migration(name));
    }
    const old = "b".repeat(40), next = "c".repeat(40);
    const pick = (hash, preset, extra) => ({ media_type: "movie", tvdb_id: 5, scope: 0, coverage: [], hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: "T", size: 1, preset, score: 90, observed_at: "2026-12-01", ...extra });
    await db.exec("set role service_role");
    const publish = (picks, replace) => db.query("select novi_publish_curation_gaps('home',$1,$2::jsonb,$3) n", [account, JSON.stringify(picks), replace]).then(result => result.rows[0].n);
    assert.equal(await publish([pick(old, "balanced", { stale: [] })], false), 1);
    assert.equal(await publish([pick(next, "balanced", { observed_at: "2026-12-27", score: 70, stale: [] })], false), 0, "a working link stays");
    const stale = [{ scope: 0, coverage: [0], hash: old, preset: "balanced", observed_at: "2026-12-01" }];
    assert.equal(await publish([pick(next, "cinema", { observed_at: "2026-12-27", score: 70, stale })], true), 1);
    assert.deepEqual((await db.query("select hash, preset from novi_curated_torrent_picks")).rows, [{ hash: next, preset: "cinema" }]);
  } finally { await db.close(); }
});
