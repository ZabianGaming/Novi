import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { PreparationCache } from "../modules/acquisition/preparation-cache.ts";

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
      finish: async (result, outcome = "finished", reason) => traces.push({ input, options, result, outcome, reason }), report() {},
    }) },
    "../devices/registration.ts": { getDevice: async () => ({ profile: { directPlayProfiles: [], maxStreamingBitRate: 100 }, platform: "test" }) },
    "../observability/request-lifetime.ts": { currentRequestLifetime: () => ({ waitUntil: promise => pending.push(promise) }) },
    "../settings/cloud-policy-store.ts": { policyConnection: () => ({
      serverId: "home", client: { rpc: () => ({ abortSignal: async () => ({ data: claim }) }) },
    }) },
    "../tvdb/client.ts": { TvdbClient: class { async getTitle() { if (title instanceof Error) throw title; return title; } } },
    "./settings.ts": { loadPlaybackSettings: async () => ({ maximumBitRate: 100 }) },
    "./prepared-episode-intro.ts": { prepareEpisodeIntro: async (...args) => intros.push(args) },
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
