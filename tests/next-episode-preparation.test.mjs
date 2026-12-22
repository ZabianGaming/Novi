import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { freshPGlite } from "./fixtures/pglite.mjs";
import ts from "typescript";
import { PreparationCache } from "../modules/acquisition/preparation-cache.ts";
import { communityIntroForRuntime, theIntroDbEpisode } from "../modules/playback/theintrodb.ts";
import { INTRODB_APP_PROVIDER, lookupIntroDbApp } from "../modules/playback/introdb-app.ts";
import { seriesIntroForRuntime } from "../modules/playback/series-intro-default.ts";

const account = "a".repeat(64);
const first = "item_series_tvdb_42_s1_e1";
const entry = (seasonNumber, episodeNumber, aired) => ({ seasonNumber, episodeNumber, aired, name: "Episode " + episodeNumber });
const show = (firstOfSeasonTwo) => ({
  tvdbId: 42, imdbId: "tt1234567", name: "Example", year: "2020", runtime: 30, genres: [], seasons: [
    { seasonNumber: 2, episodes: [entry(2, 1, firstOfSeasonTwo), entry(2, 2, "2020-01-01")] },
    { seasonNumber: 1, episodes: [entry(1, 1, "2020-01-01")] },
  ],
});

function fixture(title, claim = true, acquisitionError, result = { state: "preparing" }) {
  const exports = {}, pending = [], calls = [], traces = [], intros = [], packs = [];
  const dependencies = {
    "../acquisition/preparation-cache.ts": { PreparationCache },
    "../acquisition/service.ts": { startWatch: async (input, _report, options) => {
      calls.push({ input, options });
      if (acquisitionError) throw acquisitionError;
      return result;
    } },
    "../acquisition/version-store.ts": { versionAccountScope: () => account },
    "../acquisition/pack-workflow-binding.ts": { requestPackConsolidation: async (params) => { packs.push(params); return "started"; } },
    "../acquisition/watch-trace.ts": { createWatchTrace: (input, options) => ({
      finish: async (result, outcome = "finished", reason, preparation) => traces.push({ input, options, result, outcome, reason, preparation }), report() {},
    }) },
    "../devices/registration.ts": { getDevice: async () => ({ profile: { directPlayProfiles: [], maxStreamingBitRate: 100 }, platform: "test" }) },
    "../observability/request-lifetime.ts": { currentRequestLifetime: () => ({ waitUntil: promise => pending.push(promise) }) },
    "../settings/cloud-policy-store.ts": { policyConnection: () => ({
      serverId: "home", client: { rpc: () => ({ abortSignal: async () => ({ data: claim }) }) },
    }) },
    "../tvdb/release.ts": { isUpcomingRelease: ({ releaseDate }) => releaseDate > new Date().toISOString().slice(0, 10) },
    "../tvdb/client.ts": { TvdbClient: class { async getTitle() { if (title instanceof Error) throw title; return title; } } },
    "./settings.ts": { loadPlaybackSettings: async () => ({ maximumBitRate: 100 }) },
    "../deployment/server-store.ts": { serverStoreConfigured: () => true },
    "./prepared-episode-intro.ts": { prepareEpisodeIntro: async (...args) => {
      intros.push(args);
      return { outcome: "saved-marker" };
    } },
  };
  const source = readFileSync(new URL("../modules/playback/next-episode-preparation.ts", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => dependencies[name], process: { env: {} }, AbortSignal });
  const profile = async () => ({ preset: "balanced" });
  return { pending, calls, traces, intros, packs, prepareAfterPlaybackStarts: (session, reader = profile) =>
    exports.prepareAfterPlaybackStarts(session, reader) };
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
  assert.equal(f.calls[0].options.seasonEpisodes, undefined, "next-episode preparation no longer adopts packs");
  assert.equal(f.calls[0].options.currentTorrentId, 9);
  // The pack finder is requested for the season being watched, once per start.
  assert.deepEqual(f.packs.map(({ account: scope, tvdbId, season, profile }) => [scope, tvdbId, season, profile.preset]),
    [[account, 42, 1, "balanced"], [account, 42, 1, "balanced"]]);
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
  assert.equal(f.intros[0][4].id, session.id);
  assert.equal(f.intros[0][5], "tt1234567");
  assert.equal(f.traces[0].preparation.intro.outcome, "saved-marker");
  assert.ok(f.traces[0].preparation.sourceReadyMs >= 0);
});

test("intro prep measures one attempt and retries later with the same file and runtime", async t => {
  t.mock.timers.enable({ apis: ["Date"] });
  const exports = {}, reports = [], pending = [], logs = [], scheduled = [];
  const saved = { start_seconds: 5, end_seconds: 90, duration_seconds: 3345, allow_approximation: false };
  const owner = { id: "session_test", userId: "viewer" };
  const imdbId = "tt21064598";
  let stored = saved, verified = false, responseStatus = 200, episode = 70, failWrite = false, task;
  let seriesDefault;
  const fetch = async () => {
    if (responseStatus !== 200) return Response.json({ code: "rate_limit_exceeded" }, {
      status: responseStatus, headers: responseStatus === 429 ? { "retry-after": "90" } : {},
    });
    return Response.json({ imdb_id: imdbId, media_type: "tv", season: 1, episode,
      intro: { start_ms: 5000, end_ms: 90000, confidence: 1, submission_count: 1 } });
  };
  const dependencies = {
    "../media-items/cloud-catalog.ts": { catalogConnection: transport => ({ serverId: "preview", client: { from: () => {
      let payload;
      const query = {
        select: () => query, eq: () => query, gte: () => query, in: () => query, is: () => query, abortSignal: () => query,
        update(update) { payload = update; return query; },
        async maybeSingle() {
          await transport("https://supabase.test");
          if (payload) { scheduled.push(payload); task = payload.next_intro_retry; return { data: { id: owner.id } }; }
          return { data: stored };
        },
        upsert: (row) => ({ abortSignal: async () => {
          assert.equal(row.provider, "introdb-app");
          await transport("https://supabase.test");
          return { error: failWrite ? { code: "fixture" } : null };
        } }),
      };
      return query;
    } } }) },
    "../observability/report-failure.ts": { reportFailure: async report => reports.push(report.code) },
    "../observability/request-lifetime.ts": { currentRequestLifetime: () => ({ waitUntil: promise => pending.push(promise) }) },
    "../tvdb/client.ts": { TvdbClient: class { getSeriesImdbId() { assert.fail("Prep already has the series IMDb ID"); } } },
    "./cloud-session-store.ts": { playbackRpc: async (name, { p_id, p_user_id }) => {
      assert.equal(name, "novi_claim_next_intro_retry");
      assert.deepEqual([p_id, p_user_id], [owner.id, owner.userId]);
      const claimed = task;
      task = undefined;
      return claimed;
    } },
    "./fingerprinted-intro.ts": { readFingerprintedIntro: async (_item, _source, _account, _duration, _timeline, transport) => {
      await transport("https://supabase.test");
      return verified;
    } },
    "../torbox/client.ts": { TorBoxClient: class {
      constructor(transport) { this.transport = transport; }
      async getVideoDuration() { await this.transport("https://torbox.test"); return 3345; }
    } },
    "./theintrodb.ts": { communityIntroForRuntime, theIntroDbEpisode },
    "./introdb-app.ts": { INTRODB_APP_PROVIDER, lookupIntroDbApp },
    "./series-intro-default.ts": { seriesIntroForRuntime, readSeriesIntroDefault: async () => seriesDefault },
    "../deployment/server-store.ts": { serverStoreConfigured: () => true },
  };
  const source = readFileSync(new URL("../modules/playback/prepared-episode-intro.ts", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => dependencies[name], process: { env: {} }, AbortSignal, Date, performance, fetch,
      console: { info: event => logs.push(event) } });
  const measure = (session) => exports.prepareEpisodeIntro(`item_series_tvdb_42_s1_e${episode}`, account, "/watch/99/2", Date.now() + 26_000, session, imdbId);
  const assertRequests = (measurement, expected) => assert.deepEqual(Object.values(measurement.requests), expected);
  seriesDefault = { startSeconds: 5.125, endSeconds: 99.304 };
  const defaulted = await measure();
  assert.equal(defaulted.outcome, "saved-marker"); assertRequests(defaulted, [0, 0, 0, 0, 0]);
  seriesDefault = undefined;
  const reused = await measure();
  assert.equal(reused.outcome, "saved-marker"); assertRequests(reused, [1, 0, 0, 0, 0]);
  stored = null;
  verified = true;
  const fingerprint = await measure();
  assert.equal(fingerprint.outcome, "saved-marker"); assertRequests(fingerprint, [2, 0, 0, 0, 0]);
  verified = false;
  const fresh = await measure();
  assert.equal(fresh.outcome, "saved"); assertRequests(fresh, [2, 1, 1, 1, 0]);
  failWrite = true;
  const failedSave = await measure();
  assert.equal(failedSave.outcome, "save-failed"); assert.equal(failedSave.providerCache, "hit"); assertRequests(failedSave, [2, 1, 0, 1, 0]);
  failWrite = false;
  episode++; responseStatus = 500;
  const unavailable = await measure(owner);
  assert.equal(unavailable.providerHttpStatus, 500); assert.equal(unavailable.retryScheduled, true);
  assertRequests(unavailable, [2, 1, 1, 0, 1]);
  assert.equal(task.sourceId, "source_torbox_99_2"); assert.equal(task.durationMs, 3345000);
  assert.equal(task.imdbId, imdbId);
  assert.equal(Date.parse(scheduled[0].next_intro_retry_at) - Date.now(), 60_000);
  t.mock.timers.tick(61_000);
  responseStatus = 200;
  exports.retryNextEpisodeIntroInBackground(owner.id, owner.userId);
  exports.retryNextEpisodeIntroInBackground(owner.id, owner.userId);
  await Promise.all(pending);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].outcome, "saved");
  assertRequests(logs[0], [2, 0, 1, 1, 0]);
  episode++; responseStatus = 429;
  const limited = await measure(owner);
  assert.equal(limited.providerHttpStatus, 429); assert.equal(limited.retryAfterSeconds, 90);
  assertRequests(limited, [2, 1, 1, 0, 1]);
  assert.equal(Date.parse(scheduled[1].next_intro_retry_at) - Date.now(), 90_000);
  episode++;
  const cooldown = await measure();
  assert.equal(cooldown.providerCache, "cooldown"); assertRequests(cooldown, [2, 1, 0, 0, 0]);
  assert.deepEqual(reports, ["introdb.lookup_unavailable", "introdb.rate_limited"]);
});

test("the hosted claim is bounded, server scoped and unavailable to normal accounts", async () => {
  const db = freshPGlite();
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

test("the per-episode size count leaves out episodes that have not aired yet", async () => {
  const session = { id: "session_airing", itemId: first, sourceId: "source_torbox_9_0", userId: "viewer", deviceId: "device", plan: { method: "direct-play" } };
  const airing = show("2020-02-01");
  airing.seasons[0].episodes.push(entry(2, 3, "2099-01-01"), entry(2, 4, null));
  airing.seasons[0].episodes[1].runtimeMinutes = 70;
  const f = fixture(airing);
  f.prepareAfterPlaybackStarts(session);
  await Promise.all(f.pending);
  assert.equal(f.calls[0].input.seasonEpisodeCount, 2);
});
