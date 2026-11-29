import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { lookupIntroDbApp } from "../modules/playback/introdb-app.ts";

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
  const db = new PGlite();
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
