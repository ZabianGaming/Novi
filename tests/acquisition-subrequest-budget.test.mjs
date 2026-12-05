import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as crypto from "node:crypto";
import * as savedMediaTypes from "../modules/acquisition/saved-media-types.ts";
import { createSearchCache, memorySearchCacheStore } from "../modules/indexers/search-cache.ts";
import { directFormatAllowed } from "../modules/acquisition/direct-format.ts";
import * as identity from "../modules/acquisition/release-identity.ts";
import * as episodes from "../modules/acquisition/episode-scope.ts";
import * as anime from "../modules/acquisition/anime.ts";
import { rankEligibleReleases } from "../modules/acquisition/release-selection.ts";
import { findCachedRelease } from "../modules/acquisition/cache-priority.ts";
import { downloadCompatibilityHint } from "../modules/downloads/compatibility.ts";
import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";
import { acceptsDynamicRange, dynamicRangeFileHint } from "../modules/profiles/dynamic-range.ts";
import * as titleAliases from "../modules/acquisition/title-aliases.ts";

// Hosted Novi runs on Workers Free: 50 outgoing subrequests per request. On
// 2026-11-23 a cold TV acquisition used all 50 and failed. These tests pin the
// calls that were cut so they cannot silently grow back.
// See docs/operations/acquisition-subrequest-limit-2026-11-23.md.

function transpile(path, dependencies, extra = {}) {
 const context = { exports: {}, process: { env: {} }, Date, AbortController, AbortSignal, setTimeout, clearTimeout, ...extra, require: name => dependencies[name] ?? {} };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
 return context.exports;
}

function batchStore() {
 const memory = memorySearchCacheStore(), calls = { claim: 0, finish: 0, claimMany: 0, finishMany: 0 };
 return { calls, store: {
  mode: "shared",
  claim: (...args) => { calls.claim++; return memory.claim(...args); },
  finish: (...args) => { calls.finish++; return memory.finish(...args); },
  claimMany: async requests => { calls.claimMany++; return Promise.all(requests.map(r => memory.claim(r.provider, r.query, r.force))); },
  finishMany: async requests => { calls.finishMany++; return Promise.all(requests.map(r => memory.finish(r.provider, r.query, r.token, r.results, r.failure))); },
 } };
}

test("a federated search over seven providers costs one claim and one finish round trip", async () => {
 const { calls, store } = batchStore();
 const coordinator = createSearchCache(store, Date.now, async () => {});
 const native = Array.from({ length: 7 }, (_, index) => ({ id: `provider-${index}`, name: `Provider ${index}`, priority: index, enabled: true }));
 const api = transpile("../modules/indexers/search.ts", {
  "node:crypto": crypto,
  "./client.ts": { IndexerClient: class {}, IndexerClientError: Error },
  "./store.ts": { resolveIndexerConfigurations: async () => [], resolveNativeIndexers: async () => native },
  "./native.ts": { searchNativeIndexer: async indexer => {
   if (indexer.id === "provider-6") throw { status: 429 };
   return [{ providerId: indexer.id, providerName: indexer.name, title: "Show S01E04 1080p", seeders: 1, sourceUrl: "magnet:?xt=urn:btih:" + "a".repeat(40) }];
  } },
  "../observability/report-failure.ts": { reportFailure: async () => {} },
  "./search-cache-store.ts": { providerSearchCache: () => coordinator },
 });
 const first = await api.searchConfiguredIndexers("Show S01E04", { mediaType: "series", season: 1, episode: 4 });
 assert.equal(first.results.length, 6);
 assert.deepEqual(calls, { claim: 0, finish: 0, claimMany: 1, finishMany: 1 });
 assert.equal(first.providers.find(provider => provider.id === "provider-6").status, "failed", "a failed provider is still recorded in the batch");
 const second = await api.searchConfiguredIndexers("Show S01E04", { mediaType: "series", season: 1, episode: 4 });
 assert.equal(second.providers.filter(provider => provider.cache === "cached").length, 6);
 assert.equal(calls.claimMany, 2); assert.equal(calls.finishMany, 1, "cache hits and cooldowns record nothing");
});

test("busy providers are re-claimed together, and a failed outcome write keeps fetched results", async () => {
 const { calls, store } = batchStore();
 let busy = true;
 const claimMany = store.claimMany;
 store.claimMany = async requests => busy ? (busy = false, calls.claimMany++, requests.map(() => ({ state: "busy", entry: null }))) : claimMany(requests);
 store.finishMany = async () => { calls.finishMany++; throw new Error("storage down"); };
 const cache = createSearchCache(store, Date.now, async () => {});
 const results = await cache.many(["a", "b", "c"].map(provider => ({ provider, query: "q", load: async () => [{ title: provider }] })));
 assert.deepEqual(results.map(result => result.cache), ["live", "live", "live"]);
 assert.equal(calls.claimMany, 2, "one retry round for all busy providers"); assert.equal(calls.claim, 0);
});

test("healthy providers load and finish while another provider is busy", { timeout: 2000 }, async () => {
 const { calls, store } = batchStore();
 const claimMany = store.claimMany, finishMany = store.finishMany;
 let releaseBusy;
 const healthyFinished = new Promise(resolve => { releaseBusy = resolve; });
 store.claimMany = async requests => {
  if (requests.length === 1) throw new Error("Busy provider claim could not be refreshed");
  const claims = await claimMany(requests);
  return [{ state: "busy", entry: null }, claims[1]];
 };
 store.finishMany = async requests => {
  assert.deepEqual(requests.map(request => request.provider), ["healthy"]);
  const result = await finishMany(requests);
  releaseBusy();
  return result;
 };
 const coordinator = createSearchCache(store, Date.now, () => healthyFinished);
 const [busy, healthy] = await coordinator.many([
  { provider: "busy", query: "q", load: async () => assert.fail("busy lease should be respected") },
  { provider: "healthy", query: "q", load: async () => [{ title: "Example" }] },
 ]);
 assert.equal(busy.cache, "unavailable");
 assert.equal(healthy.cache, "live");
 assert.deepEqual(healthy.results, [{ title: "Example" }]);
 assert.equal(calls.finishMany, 1);
});

test("provider results are published before a slower provider and still share one cache write", { timeout: 2000 }, async () => {
 const { calls, store } = batchStore();
 const coordinator = createSearchCache(store);
 let markEarly, releaseSlow;
 const early = new Promise(resolve => { markEarly = resolve; });
 const slow = new Promise(resolve => { releaseSlow = resolve; });
 const fastRows = [{ title: "Fast result" }];
 const work = coordinator.many([
  { provider: "fast", query: "q", load: async () => fastRows, onResults: markEarly },
  { provider: "slow", query: "q", load: () => slow },
 ]);
 assert.deepEqual(await early, fastRows);
 assert.equal(calls.finishMany, 0);
 releaseSlow([]);
 assert.deepEqual((await work).map(result => result.results), [fastRows, []]);
 assert.equal(calls.finishMany, 1);
});

test("hosted playback lookups share one recent TorBox account listing; writes and verifications read fresh", async t => {
 const previousMode = process.env.NOVI_DEPLOYMENT_MODE;
 process.env.TORBOX_API_KEY = "budget-test-key"; process.env.NOVI_DEPLOYMENT_MODE = "cloud";
 t.after(() => { if (previousMode === undefined) delete process.env.NOVI_DEPLOYMENT_MODE; else process.env.NOVI_DEPLOYMENT_MODE = previousMode; });
 const { TorBoxClient, ACCOUNT_LISTING_REUSE_MS } = await import("../modules/torbox/client.ts");
 let listings = 0;
 const fetcher = async url => {
  const path = String(url);
  if (path.includes("torrents/mylist")) { listings++; return Response.json({ success: true, data: [{ id: 7, name: "Show.S01E04.1080p", hash: "b".repeat(40), download_finished: true, download_present: true, files: [{ id: 1, name: "Show.S01E04.1080p.mkv", size: 1e9, mimetype: "video/x-matroska" }] }] }); }
  if (path.includes("createtorrent")) return Response.json({ success: true, data: { torrent_id: 8 } });
  return Response.json({ success: true, data: null });
 };
 const client = new TorBoxClient(fetcher), other = new TorBoxClient(fetcher);
 const shared = { maxAgeMs: ACCOUNT_LISTING_REUSE_MS };
 const [one, two] = await Promise.all([client.listDownloads(shared), other.listDownloads(shared)]);
 assert.equal(listings, 1, "concurrent requests in one isolate share the listing");
 assert.equal(one[0].id, 7); one.push({}); assert.equal(two.length, 1, "each caller receives its own array");
 await client.listDownloads(shared); assert.equal(listings, 1);
 await client.listDownloads(); assert.equal(listings, 2, "callers that need current state read fresh");
 await client.createTorrent("magnet:?xt=urn:btih:" + "c".repeat(40), true);
 await client.listDownloads(shared); assert.equal(listings, 3, "adding a torrent discards the shared listing");
 await new TorBoxClient(async (...args) => fetcher(...args)).listDownloads(shared);
 assert.equal(listings, 4, "a different fetcher never sees another fetcher's listing");
 process.env.NOVI_DEPLOYMENT_MODE = "local";
 await client.listDownloads(shared); await client.listDownloads(shared);
 assert.equal(listings, 6, "a local server has no Workers limits and always reads fresh");
});

const hash = "a".repeat(40);
const input = { title: "Example", year: "2020", tvdbId: 1, mediaType: "movie", query: "Example 2020", scope: "title", directOnly: true, serverPlaybackSettings: { preferConservativeFormats: false }, streamingProfile: { preset: "balanced" }, deviceProfile: { directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }] } };

/** Counts every storage and provider call the acquisition service makes. */
function service(downloads, rows = []) {
 const counts = {};
 const count = (name, value) => (...args) => { counts[name] = (counts[name] ?? 0) + 1; return typeof value === "function" ? value(...args) : value; };
 const dependencies = {
  "./saved-media-types.ts": savedMediaTypes,
  "./saved-media-store.ts": { SavedMediaError: Error, listSavedMedia: count("savedMedia", async () => ({ versions: [], defaultEdition: null })) },
  "../deployment/profile.ts": { deploymentMode: () => "cloud" },
  "../runtime": { getRuntimeBindings: () => ({}), databaseBinding: () => null, mediaBinding: () => null },
  "../profiles/streaming-profile": { normalizeStreamingProfile: value => value, streamingFit: () => 0, nearStreamingTarget: () => false },
  "./curated-torrents.ts": { replacedCuratedHashes: count("replacedCurated", async () => []), lookupCuratedTorrent: count("curated", async () => null) },
  "./torbox-file-references.ts": { readTorBoxFileReference: count("fileReference", async () => null), rememberTorBoxFile: count("rememberFile", async () => {}) },
  "./added-torrents.ts": { recordAddedTorrent: count("recordAdded", async () => {}) },
  "../profiles/search-profiles": { getPlaybackQuality: count("quality", async () => ({ id: "balanced", quality: 70, efficientSize: 60 })), resolveSearchProfile: count("searchProfile", async () => ({ id: "balanced" })) },
  "../playback/settings.ts": { loadPlaybackSettings: count("playbackSettings", async () => ({ preferConservativeFormats: false })) },
  "./version-store": { versionItemKey: () => "item", versionAccountScope: async () => "scope", readVersions: count("readVersions", async () => rows), saveVersions: count("saveVersions", async () => {}) },
  "./direct-format": { directFormatAllowed }, "./release-identity": identity, "./episode-scope.ts": episodes, "./anime.ts": anime,
  "./release-match": { hasPlausibleMediaIntent: () => true }, "./release-language": { acceptsPlaybackLanguage: () => true },
  "./playback-profile": { isBrowserCompatibleName: () => true, candidateScore: () => 0 },
  "../downloads/compatibility.ts": { downloadCompatibilityHint }, "../profiles/dynamic-range.ts": { dynamicRangeFileHint, acceptsDynamicRange },
  "./release-selection": { rankEligibleReleases }, "./cache-priority": { findCachedRelease }, "./torrent-hash.ts": { magnetInfoHash },
  "./cloud-queue.ts": { assertQueueLease: async () => {} },
  "../deployment/server-store.ts": { serverStoreConfigured: () => true },
  "./title-aliases.ts": titleAliases, "./prepared-search": { searchWatchReleases: count("search", async () => ({ results: [{ providerId: "fixture", providerName: "Fixture", protocol: "native", resultId: "one", title: "Example.2020.720p.x264", size: 1e9, categories: [], sourceUrl: `magnet:?xt=urn:btih:${hash}` }] })) },
  "../torbox/client": { ACCOUNT_LISTING_REUSE_MS: 20_000, TorBoxClientError: class extends Error {}, TorBoxClient: class {
   supportsWebStreaming = count("torboxAccount", async () => false);
   listDownloads = count("listDownloads", async options => { assert.ok(options?.maxAgeMs > 0, "playback lookups may share a recent listing"); return downloads; });
   getDownload = count("getDownload", async id => downloads.find(download => download.id === id) ?? null);
   cachedHashes = count("cachedHashes", async hashes => new Set(hashes));
   cachedFiles = count("cachedFiles", async hashes => new Map(hashes.map(hash => [hash, [{ name: "Example.2020.720p.x264.mp4", size: 1e9, mediaType: "video/mp4" }]])));
   createTorrent = count("createTorrent", async () => ({ jobId: "99", detail: "Prepared" }));
  } },
 };
 const exports = transpile("../modules/acquisition/service.ts", dependencies, { process: { env: {} } });
 return { counts, exports };
}

test("a cold acquisition reads each setting once and lists the TorBox account once", async () => {
 const { counts, exports } = service([]);
 const result = await exports.startWatch({ ...input });
 assert.equal(result.state, "preparing"); assert.equal(result.jobId, "99");
 assert.equal(counts.readVersions, 1, "saved versions are read once and reused for the release choice");
 assert.equal(counts.quality, 1, "search profiles are read once");
 assert.equal(counts.playbackSettings ?? 0, 0, "the route's playback settings are reused");
 assert.equal(counts.listDownloads, 1);
 assert.equal(counts.search, 1);
 assert.equal(counts.cachedFiles, 1, "cached candidates share a bounded file-metadata request");
 assert.equal(counts.getDownload, 1, "the first readiness check uses only the submitted torrent ID");
 // Storage and provider calls the service makes directly. The federated search
 // adds two cache round trips plus one request per provider on top. The cached
 // path gets one metadata batch and one short readiness request.
 const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
 assert.ok(total <= 15, `cold acquisition made ${total} direct calls: ${JSON.stringify(counts)}`);
});

test("polling a job TorBox has not listed yet never downloads the whole account", async () => {
 const { counts, exports } = service([]);
 const poll = await exports.inspectWatch("Example", "123", null, null, "2020", "movie", null, false, { ...input, scope: "poll" });
 assert.equal(poll.state, "missing"); assert.equal(poll.jobId, "123");
 assert.equal(counts.getDownload, 1); assert.equal(counts.listDownloads ?? 0, 0);
 const ready = { id: 123, hash, name: "Example.2020.720p.x264", ready: true, cached: true, files: [{ id: 0, name: "Example.2020.720p.x264.mp4", size: 1e9, mediaType: "video/mp4", streamable: true }] };
 const found = service([ready]);
 const listed = await found.exports.inspectWatch("Example", "123", null, null, "2020", "movie", null, false, { ...input, scope: "poll" });
 assert.equal(listed.streamHref, "/watch/123/0"); assert.equal(found.counts.listDownloads ?? 0, 0);
});
