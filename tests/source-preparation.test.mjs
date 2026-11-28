import * as deploymentProfile from "../modules/deployment/profile.ts";
import * as deploymentCapabilities from "../modules/deployment/capabilities.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { PreparationCache } from "../modules/acquisition/preparation-cache.ts";
import * as httpProblem from "../modules/http/problem.ts";
import { omitReleaseTitleApostrophes } from "../modules/acquisition/release-identity.ts";

test("Play joins preparation and later reuses its result until expiry", async () => {
  let now = 0, calls = 0, finish;
  const cache = new PreparationCache(100, 4, 2, () => now);
  const load = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const warming = cache.run("movie", load, true);
  await Promise.resolve();
  const play = cache.run("movie", () => assert.fail("duplicate search"));
  finish(["candidate"]);
  assert.deepEqual(await warming, await play);
  assert.deepEqual(await cache.run("movie", load), ["candidate"]);
  assert.equal(calls, 1);
  now = 101;
  assert.equal(await cache.run("movie", async () => "new"), "new");
});

test("background concurrency and entry limits do not block foreground searches", async () => {
  const cache = new PreparationCache(100, 2, 1);
  let finish;
  const pending = cache.run("a", () => new Promise(resolve => { finish = resolve; }), true);
  await Promise.resolve();
  assert.equal(await cache.run("b", () => assert.fail("over concurrency"), true), null);
  assert.equal(await cache.run("b", async () => "foreground"), "foreground");
  finish("a"); await pending;
  await cache.run("b", async () => "b", true);
  assert.equal(await cache.run("c", () => assert.fail("over capacity"), true), null);
  assert.equal(await cache.run("c", async () => "foreground"), "foreground");
});

test("failed and incomplete preparation is retried; foreground results do not become stale cache", async () => {
  const cache = new PreparationCache();
  await assert.rejects(cache.run("a", async () => { throw Error("offline"); }, true), /offline/);
  assert.equal(await cache.run("a", async () => "retry"), "retry");
  await cache.run("a", async () => "partial", true, () => false);
  assert.equal(await cache.run("a", async () => "fresh"), "fresh");
  assert.equal(await cache.run("a", async () => "newer"), "newer");
});

function preparedFixture(options = {}) {
  let calls = 0, configuration = "first";
  const exports = {}, searches = [];
  const dependencies = {
    "./preparation-cache.ts": { PreparationCache },
    "./release-identity.ts": { omitReleaseTitleApostrophes },
    "../indexers/store": { resolveIndexerConfigurations: async () => options.configured ?? [{ id: configuration }], resolveNativeIndexers: async () => options.native ?? [] },
    "../indexers/search": { searchConfiguredIndexers: async (...args) => { calls++; searches.push(args); return { results: [{ sourceUrl: "server-only-reference" }], providers: [{ status: "ok" }] }; } },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../modules/acquisition/prepared-search.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => { if (name === "@/modules/http/problem") return httpProblem; if (name.includes("/deployment/profile")) return options.mode ? { deploymentMode: () => options.mode } : deploymentProfile; if (name.includes("/deployment/capabilities")) return deploymentCapabilities; assert.ok(dependencies[name], name); return dependencies[name]; }, process, crypto, TextEncoder, Uint8Array });
  return { ...exports, searches, calls: () => calls, change: () => { configuration = "second"; } };
}

test("hosted pack rounds use at most two enabled text indexers and no IMDb lookup", async () => {
  const fixture = preparedFixture({ mode: "cloud", configured: [],
    native: ["torrentio", "audiobookbay", "1337x", "thepiratebay", "limetorrents"].map(id => ({ id, enabled: true })) });
  const input = { userId: "viewer", tvdbId: 1, title: "Grey’s Anatomy", mediaType: "series", season: 1, episode: 1, imdbId: "tt0413573" };
  await fixture.searchWatchReleases(input, "Grey’s Anatomy S01E01", false, undefined, undefined, true);
  await fixture.searchWatchReleases(input, "Grey’s Anatomy S01", false, undefined, "season", true);
  await fixture.searchWatchReleases(input, "Grey’s Anatomy", false, undefined, "series", true);
  assert.deepEqual(fixture.searches.map(([query]) => query), ["Grey’s Anatomy S01E01", "Greys Anatomy S01", "Greys Anatomy"]);
  assert.equal(fixture.searches[0][1].imdbId, input.imdbId);
  for (const [, context, configuration] of fixture.searches.slice(1)) {
    assert.equal(context.imdbId, null);
    assert.equal(context.episode, null);
    assert.equal(configuration[1].map(indexer => indexer.id).join(","), "thepiratebay,limetorrents");
  }
  assert.equal(fixture.searches[1][1].season, 1);
  assert.equal(fixture.searches[2][1].season, null);
});

test("discovery is isolated by actor, title/episode and provider configuration", async () => {
  const fixture = preparedFixture();
  const input = { userId: "alice", tvdbId: 1, title: "Example", query: "Example S01E01", mediaType: "series", season: 1, episode: 1 };
  await fixture.prepareWatchSearch(input);
  await fixture.searchWatchReleases(input, input.query);
  assert.equal(fixture.calls(), 1);
  await fixture.searchWatchReleases({ ...input, userId: "bob" }, input.query);
  await fixture.searchWatchReleases({ ...input, episode: 2 }, input.query);
  await fixture.searchWatchReleases({ ...input, tvdbId: 2 }, input.query);
  fixture.change();
  await fixture.searchWatchReleases(input, input.query);
  assert.equal(fixture.calls(), 5);
});

test("indexer progress is emitted for a real search, not a reused prepared result", async () => {
  const fixture = preparedFixture(), stages = [];
  const input = { userId: "alice", tvdbId: 1, title: "Example", query: "Example S01E01", mediaType: "series", season: 1, episode: 1 };
  await fixture.searchWatchReleases(input, input.query, true, () => stages.push("indexers"));
  await fixture.searchWatchReleases(input, input.query, false, () => stages.push("unexpected"));
  assert.deepEqual(stages, ["indexers"]);
  assert.equal(fixture.calls(), 1);
});

test("page preparation only registers the device and sends a scoped discovery request", async () => {
  const requests = [], exports = {};
  const dependencies = {
    "./resume-source": {}, "./torbox-retry": {}, "./client-device": { measuredWebDeviceForPlayback: () => ({ id: "device" }), clientDeviceId: () => "device" },
    "@/modules/accounts/client": { getActiveAccount: () => ({ id: "alice" }) },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/acquisition-client.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => name === "@/modules/http/problem" ? httpProblem : dependencies[name], fetch: async (url, init) => { requests.push({ url, body: JSON.parse(init.body) }); return new Response(null, { status: 204 }); } });
  const title = { name: "Example", tvdbId: 1, mediaType: "series" };
  await exports.prepareWatch(title, { kind: "title" });
  assert.equal(requests.length, 0);
  await exports.prepareWatch(title, { kind: "episode", seasonNumber: 2, episodeNumber: 3 });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, "/api/v1/acquisition/watch");
  assert.equal(requests[1].body.phase, "prepare");
  assert.equal(requests[1].body.directOnly, true);
  assert.equal(requests[1].body.episode, 3);
});

test("preparation API returns no acquisition references and never starts playback or submits torrents", async () => {
  let actor = { id: "alice" }, enabled = true, searches = 0;
  const exports = {};
  class AcquisitionError extends Error { constructor(message, status, code) { super(message); this.status = status; this.code = code; } }
  const dependencies = {
    "@/modules/profiles/streaming-profile": { normalizeStreamingProfile: value => value },
    "@/modules/playback/settings": { loadPlaybackSettings: async () => ({ maximumBitRate: 10e6 }) },
    "@/modules/torbox/playback-settings": { loadTorBoxPlaybackSettings: async () => ({ directStreamingEnabled: enabled }) },
    "@/modules/acquisition/hdr-verification": { verifyWatchDynamicRange: () => assert.fail("no media verification") },
    "@/modules/devices/registration": { getDevice: async (_db, user) => user === "alice" ? { platform: "Windows", profile: { directPlayProfiles: [], maxStreamingBitRate: 10e6 } } : null },
    "@/modules/runtime": { getRuntimeBindings: () => ({}) },
    "@/modules/library/client": { LocalLibraryError: class extends Error {} },
    "@/modules/acquisition/service": { AcquisitionError, prepareWatchBackups: async input => { assert.equal(input.userId, "alice"); searches++; }, startWatch: () => assert.fail("no acquisition"), inspectTorBoxWatch: () => assert.fail("no provider requests") },
    "@/modules/indexers/client": { IndexerClientError: class extends Error {} },
    "@/modules/torbox/client": { TorBoxClientError: class extends Error {} },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => actor },
    "@/modules/accounts/supabase-config": { getSupabaseAuthConfiguration: () => ({ configured: true }) },
    "@/modules/profiles/account-streaming-profile": { readAccountStreamingProfile: async () => ({}), StreamingProfileError: class extends Error {} },
    "@/modules/acquisition/transient-errors": { acquisitionTransientFailure: () => null },
    "@/modules/acquisition/watch-progress": {},
    "@/modules/acquisition/watch-trace": {},
    "@/modules/acquisition/prepared-search": { prepareWatchSearch: async input => { assert.equal(input.userId, "alice"); searches++; return { sourceUrl: "must-never-leak" }; } },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/acquisition/watch/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => { if (name === "@/modules/http/problem") return httpProblem; if (name.includes("/deployment/profile")) return deploymentProfile; if (name.includes("/deployment/capabilities")) return deploymentCapabilities; assert.ok(dependencies[name], name); return dependencies[name]; }, Response });
  const body = { tvdbId: 1, title: "Example", query: "Example 2020", mediaType: "movie", deviceId: `device_${"a".repeat(32)}`, phase: "prepare", directOnly: true, userId: "spoofed" };
  const request = overrides => exports.POST(new Request("https://novi.test/api/v1/acquisition/watch", { method: "POST", body: JSON.stringify({ ...body, ...overrides }) }));
  const response = await request({});
  assert.deepEqual(await response.json(), { state: "prepared" });
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(searches, 1);
  assert.equal((await request({ mediaType: "series" })).status, 400);
  enabled = false;
  assert.deepEqual(await (await request({})).json(), { state: "skipped" });
  assert.equal(searches, 1);
  actor = null;
  assert.equal((await request({})).status, 401);
  assert.equal(searches, 1);
});
