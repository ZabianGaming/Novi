import assert from "node:assert/strict";
import test from "node:test";
import { lookupTheIntroDb, matchTheIntroDb, theIntroDbEpisode } from "../modules/playback/theintrodb.ts";

const episode = { series: 364412, season: 1, episode: 4 };
const intro = { start_ms: 5004, end_ms: 94053, confidence: 0.99, submission_count: 8 };
const payload = { tvdb_id: episode.series, type: "tv", season: episode.season, episode: episode.episode,
  group_duration_ms: 3413000, intro: [intro], credits: [{ start_ms: 3330000, end_ms: null }] };

test("matches one corroborated intro to a close, known release group and ignores credits", () => {
  assert.deepEqual(theIntroDbEpisode("item_series_tvdb_364412_s1_e4"), episode);
  assert.equal(theIntroDbEpisode("item_movie_tvdb_364412"), null);
  assert.deepEqual(matchTheIntroDb(payload, episode, 3415000), { status: "matched", intro: { startSeconds: 5.004, endSeconds: 94.053, durationSeconds: 3415 } });
  assert.equal(matchTheIntroDb({ ...payload, intro: [{ ...intro, start_ms: null }] }, episode, 3415000).intro.startSeconds, 0);
});

test("refuses unknown groups, different episodes, unsupported ranges and conflicts", () => {
  assert.equal(matchTheIntroDb(payload, episode, 3415001).status, "version-mismatch");
  assert.equal(matchTheIntroDb({ ...payload, group_duration_ms: null }, episode, 3415000).status, "version-mismatch");
  assert.equal(matchTheIntroDb({ ...payload, episode: 5 }, episode, 3415000).status, "ambiguous");
  assert.equal(matchTheIntroDb({ ...payload, intro: [] }, episode, 3415000).status, "no-data");
  assert.equal(matchTheIntroDb({ ...payload, intro: [intro, intro] }, episode, 3415000).status, "ambiguous");
  for (const modified of [{ submission_count: 1 }, { confidence: 0.89 }, { end_ms: 160000 }, { end_ms: Infinity }, { start_ms: -1 }]) {
    assert.equal(matchTheIntroDb({ ...payload, intro: [{ ...intro, ...modified }] }, episode, 3415000).status, "ambiguous");
  }
  assert.equal(matchTheIntroDb({ ...payload, recap: [{ start_ms: 0, end_ms: 8000 }] }, episode, 3415000).status, "ambiguous");
});

test("retries a transient provider failure once and treats a missing episode as final", async () => {
  let attempts = 0;
  const send = async () => ++attempts === 1 ? new Response(null, { status: 503 }) : Response.json(payload);
  assert.equal((await lookupTheIntroDb(episode, 3414900, send)).status, "matched");
  assert.equal(attempts, 2);
  const absent = async () => { attempts++; return new Response(null, { status: 404 }); };
  assert.equal((await lookupTheIntroDb({ ...episode, episode: 7 }, 3414900, absent)).status, "no-data");
  assert.equal(attempts, 3);
});

test("public lookup sends only episode coordinates and runtime, caches and pauses after rate limits", async () => {
  let calls = 0;
  const send = async (request, init) => {
    calls++;
    assert.equal(request.origin, "https://api.theintrodb.org");
    assert.equal(request.pathname, "/v4/media");
    assert.deepEqual([...request.searchParams.keys()].sort(), ["details", "duration_ms", "episode", "merge_unknown", "season", "tvdb_id"]);
    assert.equal(request.searchParams.get("merge_unknown"), "false");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    return calls === 1 ? Response.json(payload) : new Response(null, { status: 429, headers: { "retry-after": "10" } });
  };
  assert.equal((await lookupTheIntroDb(episode, 3415000, send)).status, "matched");
  assert.equal((await lookupTheIntroDb(episode, 3415000, send)).status, "matched");
  assert.equal(calls, 1);
  assert.equal((await lookupTheIntroDb({ ...episode, episode: 5 }, 3415000, send)).status, "unavailable");
  assert.equal((await lookupTheIntroDb({ ...episode, episode: 6 }, 3415000, send)).status, "unavailable");
  assert.equal(calls, 2);
});
