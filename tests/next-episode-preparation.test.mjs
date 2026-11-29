import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { PreparationCache } from "../modules/acquisition/preparation-cache.ts";
import { communityIntroForRuntime, lookupTheIntroDb, theIntroDbEpisode } from "../modules/playback/theintrodb.ts";

const account = "a".repeat(64);
const first = "item_series_tvdb_42_s1_e1";
const entry = (seasonNumber, episodeNumber, aired) => ({ seasonNumber, episodeNumber, aired, name: "Episode " + episodeNumber });
const show = (firstOfSeasonTwo) => ({
  tvdbId: 42, name: "Example", year: "2020", runtime: 30, genres: [], seasons: [
    { seasonNumber: 2, episodes: [entry(2, 1, firstOfSeasonTwo), entry(2, 2, "2020-01-01")] },
    { seasonNumber: 1, episodes: [entry(1, 1, "2020-01-01")] },
  ],
});

function fixture(title, claim = true, acquisitionError, result = { state: "preparing" }) {
  const exports = {}, pending = [], calls = [], traces = [], intros = [];
  const dependencies = {
    "../acquisition/preparation-cache.ts": { PreparationCache },
    "../acquisition/service.ts": { startWatch: async (input, _report, options) => {
      calls.push({ input, options });
      if (acquisitionError) throw acquisitionError;
      return result;
    } },
    "../acquisition/version-store.ts": { versionAccountScope: () => account },
    "../acquisition/watch-trace.ts": { createWatchTrace: (input, options) => ({
      finish: async (result, outcome = "finished", reason, preparation) => traces.push({ input, options, result, outcome, reason, preparation }), report() {},
    }) },
    "../devices/registration.ts": { getDevice: async () => ({ profile: { directPlayProfiles: [], maxStreamingBitRate: 100 }, platform: "test" }) },
    "../observability/request-lifetime.ts": { currentRequestLifetime: () => ({ waitUntil: promise => pending.push(promise) }) },
    "../settings/cloud-policy-store.ts": { policyConnection: () => ({
      serverId: "home", client: { rpc: () => ({ abortSignal: async () => ({ data: claim }) }) },
    }) },
    "../tvdb/client.ts": { TvdbClient: class { async getTitle() { if (title instanceof Error) throw title; return title; } } },
    "./settings.ts": { loadPlaybackSettings: async () => ({ maximumBitRate: 100 }) },
    "./prepared-episode-intro.ts": { prepareEpisodeIntro: async (...args) => {
      intros.push(args);
      return { outcome: "saved-marker" };
    } },
  };
  const source = readFileSync(new URL("../modules/playback/next-episode-preparation.ts", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => dependencies[name], process: { env: { NOVI_POLICY_STORE: "supabase" } }, AbortSignal });
  const profile = async () => ({ preset: "balanced" });
  return { pending, calls, traces, intros, prepareAfterPlaybackStarts: (session, reader = profile) =>
    exports.prepareAfterPlaybackStarts(session, undefined, reader) };
}

test("playback schedules only the immediate aired successor and coalesces repeated starts", async () => {
  const session = { id: "session_test", itemId: first, sourceId: "source_torbox_9_0", userId: "viewer", deviceId: "device", plan: { method: "direct-play" } };
  const f = fixture(show("2020-02-01"));
  f.prepareAfterPlaybackStarts(session);
  f.prepareAfterPlaybackStarts(session);
  await Promise.all(f.pending);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].input.query, "Example S02E01");
  assert.equal(f.calls[0].input.userId, "viewer");
  assert.equal(f.calls[0].input.streamingProfile.preset, "balanced");
  assert.equal(f.calls[0].options.nextEpisode, true);
  assert.deepEqual([...f.calls[0].options.seasonEpisodes], [1, 2]);
  assert.equal(f.calls[0].options.currentTorrentId, 9);
  assert.equal(f.traces.length, 1);
  assert.equal(f.traces[0].input.season, 2);
  assert.equal(f.traces[0].options.fromItemId, first);
  assert.equal(f.traces[0].options.sessionId, session.id);
  for (const unavailable of [fixture(show("2099-01-01")), fixture(show(null)), fixture(show("2020-01-01"), false)]) {
    unavailable.prepareAfterPlaybackStarts(session);
    await Promise.all(unavailable.pending);
    assert.equal(unavailable.calls.length, 0, "an unaired or already claimed episode must not launch acquisition");
  }
  for (const [fixtureResult, reason, outcome] of [
    [fixture(show(null)), "no-aired-successor", "skipped"],
    [fixture(show("2020-01-01"), false), "claim-denied", "skipped"],
    [fixture(new Error("Secret provider payload")), "metadata-unavailable", "failed"],
  ]) {
    fixtureResult.prepareAfterPlaybackStarts(session);
    await Promise.all(fixtureResult.pending);
    assert.equal(fixtureResult.traces[0].reason, reason);
    assert.equal(fixtureResult.traces[0].outcome, outcome);
    assert.equal(fixtureResult.traces[0].input.episode, 1);
    assert.doesNotMatch(JSON.stringify(fixtureResult.traces), /Secret provider payload/);
  }
  const noSource = fixture(show("2020-01-01"), true, { code: "no_acquisition_candidate" });
  noSource.prepareAfterPlaybackStarts(session);
  await Promise.all(noSource.pending);
  assert.equal(noSource.traces[0].reason, "no-playable-source");
  assert.equal(noSource.traces[0].input.season, 2);
  const noProfile = fixture(show("2020-01-01"));
  noProfile.prepareAfterPlaybackStarts(session, async () => { throw new Error("profile request failed"); });
  await Promise.all(noProfile.pending);
  assert.equal(noProfile.calls.length, 0);
  assert.equal(noProfile.traces[0].reason, "profile-unavailable");
});

test("background marker lookup uses the ready successor's exact TorBox file", async () => {
  const session = { id: "session_test", itemId: first, sourceId: "source_torbox_9_0", userId: "viewer", deviceId: "device", plan: { method: "direct-play" } };
  const f = fixture(show("2020-01-01"), true, undefined, { state: "ready", streamHref: "/watch/99/2" });
  f.prepareAfterPlaybackStarts(session);
  await Promise.all(f.pending);
  assert.deepEqual(f.intros[0].slice(0, 3), ["item_series_tvdb_42_s2_e1", account, "/watch/99/2"]);
  assert.equal(f.traces[0].preparation.intro.outcome, "saved-marker");
  assert.ok(f.traces[0].preparation.sourceReadyMs >= 0);
});

test("intro preparation counts saved, fresh and provider-failure requests", async () => {
  const exports = {}, reports = [];
  const saved = { start_seconds: 5, end_seconds: 90, duration_seconds: 3345, allow_approximation: false };
  let stored = saved, responseStatus = 200, episode = 70, failWrite = false;
  const fetch = async () => {
    if (responseStatus !== 200) return Response.json({ code: "rate_limit_exceeded" }, {
      status: responseStatus, headers: responseStatus === 429 ? { "retry-after": "10" } : {},
    });
    return Response.json({ tvdb_id: 42, type: "tv", season: 1, episode, group_duration_ms: 3345000,
      intro: [{ start_ms: 5000, end_ms: 90000, confidence: 0.99, submission_count: 4 }] });
  };
  const dependencies = {
    "../media-items/cloud-catalog.ts": { catalogConnection: transport => ({ serverId: "preview", client: { from: () => {
      const query = {
        select: () => query, eq: () => query, gte: () => query, abortSignal: () => query,
        async maybeSingle() { await transport("https://supabase.test"); return { data: stored }; },
        upsert: () => ({ abortSignal: async () => {
          await transport("https://supabase.test");
          return { error: failWrite ? { code: "fixture" } : null };
        } }),
      };
      return query;
    } } }) },
    "../observability/report-failure.ts": { reportFailure: async report => reports.push(report.code) },
    "../torbox/client.ts": { TorBoxClient: class {
      constructor(transport) { this.transport = transport; }
      async getVideoDuration() { await this.transport("https://torbox.test"); return 3345; }
    } },
    "./theintrodb.ts": { communityIntroForRuntime, lookupTheIntroDb, theIntroDbEpisode },
  };
  const source = readFileSync(new URL("../modules/playback/prepared-episode-intro.ts", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => dependencies[name], process: { env: { NOVI_CATALOG_STORE: "supabase" } }, AbortSignal, performance, fetch });
  const measure = () => exports.prepareEpisodeIntro(`item_series_tvdb_42_s1_e${episode}`, account, "/watch/99/2", Date.now() + 26_000);
  const assertRequests = (measurement, expected) => assert.deepEqual(Object.values(measurement.requests), expected);
  const reused = await measure();
  assert.equal(reused.outcome, "saved-marker"); assertRequests(reused, [1, 0, 0, 0]);
  stored = null;
  const fresh = await measure();
  assert.equal(fresh.outcome, "saved"); assertRequests(fresh, [1, 1, 1, 1]);
  failWrite = true;
  const failedSave = await measure();
  assert.equal(failedSave.outcome, "save-failed"); assert.equal(failedSave.providerCache, "hit"); assertRequests(failedSave, [1, 1, 0, 1]);
  episode++; responseStatus = 500;
  const unavailable = await measure();
  assert.equal(unavailable.providerHttpStatus, 500); assertRequests(unavailable, [1, 1, 2, 0]);
  episode++; responseStatus = 429;
  const limited = await measure();
  assert.equal(limited.providerHttpStatus, 429); assert.equal(limited.retryAfterSeconds, 10); assertRequests(limited, [1, 1, 1, 0]);
  episode++;
  const cooldown = await measure();
  assert.equal(cooldown.providerCache, "cooldown"); assertRequests(cooldown, [1, 1, 0, 0]);
  assert.deepEqual(reports, ["introdb.lookup_unavailable", "introdb.rate_limited"]);
});

test("the hosted claim is bounded, server scoped and unavailable to normal accounts", async () => {
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    const sql = readFileSync(new URL("../supabase/migrations/202611270002_next_episode_preparation.sql", import.meta.url), "utf8");
    await db.exec(sql);
    await db.exec(sql);
    await db.exec("set role service_role");
    const claim = async (item, server = "home") => (await db.query("select public.novi_claim_next_episode_preparation($1,$2,$3) as claimed",
      [server, account, item])).rows[0].claimed;
    assert.equal(await claim(first), true);
    assert.equal(await claim(first), false);
    assert.equal(await claim("item_series_tvdb_42_s1_e2"), true);
    assert.equal(await claim("item_series_tvdb_42_s1_e3"), false);
    assert.equal(await claim(first, "preview"), true);
    await db.query("update public.novi_next_episode_preparation set recent=jsonb_build_object($1::text, now() - interval '20 minutes') where server_id='home'", [first]);
    assert.equal(await claim(first), true);
    await db.exec("reset role; set role authenticated");
    await assert.rejects(claim(first), /permission denied/);
  } finally { await db.close(); }
});
