import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { lookupIntroDbApp } from "../modules/playback/introdb-app.ts";
import { introSkipDecision } from "../modules/playback/intro-markers.ts";
import { seriesIntroForRuntime } from "../modules/playback/series-intro-default.ts";

const series = "tt21064598";
const coordinates = episode => ({ imdbId: series, season: 1, episode });
const payload = episode => ({ imdb_id: series, media_type: "tv", season: 1, episode, no_intro: false,
  intro: { start_ms: 156000, end_ms: 197000, confidence: 1, submission_count: 1 }, recap: null });

test("uses the episode's community range after checking the actual playback runtime", async () => {
  const send = async (url, init) => {
    assert.equal(url.href, `https://api.introdb.app/segments?imdb_id=${series}&season=1&episode=2`);
    assert.equal(new Headers(init.headers).has("authorization"), false);
    assert.equal(init.redirect, "manual");
    return Response.json(payload(2));
  };
  const matched = await lookupIntroDbApp(coordinates(2), 2_600_000, send);
  assert.equal(matched.status, "matched");
  assert.deepEqual(matched.intro, { startSeconds: 156, endSeconds: 197, durationSeconds: 2600 });
  assert.equal(matched.reference.allowApproximation, false);
  const noFetch = () => assert.fail("Expected to reuse the episode response");
  assert.equal((await lookupIntroDbApp(coordinates(2), 350_000, noFetch)).status, "version-mismatch");
  assert.equal((await lookupIntroDbApp(coordinates(2), 2_550_000, noFetch)).intro.durationSeconds, 2550);
});

test("ignores missing, mismatched, invalid or recap-overlapping intro markers", async () => {
  for (const [episode, overrides, status] of [
    [3, { episode: 99 }, "ambiguous"],
    [4, { intro: null }, "no-data"],
    [5, { no_intro: true }, "no-data"],
    [6, { recap: { start_ms: 0, end_ms: 180000 } }, "ambiguous"],
    [7, { intro: { start_ms: 156000, end_ms: 156100 } }, "ambiguous"],
  ]) {
    const result = await lookupIntroDbApp(coordinates(episode), 2_600_000, async () => Response.json({ ...payload(episode), ...overrides }));
    assert.equal(result.status, status);
  }
});

test("provider migration labels legacy rows and preserves old writers", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create table public.novi_prepared_episode_intros (id integer primary key); insert into public.novi_prepared_episode_intros values (1)");
    const sql = await readFile(new URL("../supabase/migrations/202611290002_prepared_intro_provider.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql);
    await db.exec("insert into public.novi_prepared_episode_intros (id) values (2); insert into public.novi_prepared_episode_intros (id, provider) values (3, 'introdb-app')");
    assert.deepEqual((await db.query("select provider from public.novi_prepared_episode_intros order by id")).rows.map(row => row.provider),
      ["theintrodb", "theintrodb", "introdb-app"]);
    await assert.rejects(db.exec("insert into public.novi_prepared_episode_intros (id, provider) values (4, 'unknown')"), /check constraint/);
  } finally { await db.close(); }
});

test("the series default stores one reusable range and keeps the normal playback bounds", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    const sql = await readFile(new URL("../supabase/migrations/202611290003_series_intro_defaults.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql);
    await db.exec("set role service_role");
    await db.exec("insert into public.novi_series_intro_defaults values (364412, 5.125, 99.304)");
    await assert.rejects(db.exec("insert into public.novi_series_intro_defaults values (364412, 10, 90)"), /duplicate key/);
    await assert.rejects(db.exec("insert into public.novi_series_intro_defaults values (22, 100, 95)"), /check constraint/);
    const { rows } = await db.query("select start_seconds, end_seconds from public.novi_series_intro_defaults where series_tvdb_id=364412");
    assert.deepEqual(rows, [{ start_seconds: 5.125, end_seconds: 99.304 }]);
    const range = { startSeconds: rows[0].start_seconds, endSeconds: rows[0].end_seconds };
    const marker = seriesIntroForRuntime(range, 3_580_000);
    assert.equal(introSkipDecision(marker, 0, 3580), "before-intro");
    assert.equal(introSkipDecision(marker, 14, 3580), 97.304);
    assert.equal(seriesIntroForRuntime(range, 150_000), undefined);
    await db.exec("reset role; set role authenticated;");
    await assert.rejects(db.query("select * from public.novi_series_intro_defaults"), /permission denied/);
  } finally { await db.close(); }
});
