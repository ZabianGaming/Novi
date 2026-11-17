import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { readFileSync } from "node:fs";
import * as types from "../modules/acquisition/saved-media-types.ts";
import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";
import { matchesEpisodeFile } from "../modules/acquisition/episode-scope.ts";

class SavedMediaError extends Error { constructor(message, status = 503) { super(message); this.status = status; } }
function fixture() {
  const hash = "a".repeat(40);
  const state = { writes: [], creates: 0, cacheChecks: 0, searches: [], response: { results: [], providers: [] }, cached: true, downloads: [], title: { name: "The Hobbit", year: "2012", imdbId: "tt0903624", seasons: [{ episodes: [{ seasonNumber: 1, episodeNumber: 1 }, { seasonNumber: 1, episodeNumber: 2 }] }] } };
  state.download = { id: 19, hash, name: "A shared movie pack", size: 200, ready: true, files: [{ id: 0, name: "First.Movie.2020.Extended.mkv", size: 100, streamable: true }, { id: 1, name: "Second.Movie.2022.mkv", size: 100, streamable: true }] };
  const client = { getDownload: async () => state.download, listDownloads: async () => state.downloads,
    cachedHashes: async () => { state.cacheChecks++; return new Set(state.cached ? [hash] : []); }, createTorrent: async (magnet, cachedOnly) => { state.creates++; assert.equal(cachedOnly, true); assert.equal(magnet, `magnet:?xt=urn:btih:${hash}`); return { jobId: "19" }; } };
  const dependencies = {
    "../torbox/client.ts": { TorBoxClient: class { constructor() { return client; } } },
    "../tvdb/client.ts": { TvdbClient: class { async getTitle() { return state.title; } } },
    "../indexers/search.ts": { searchConfiguredIndexers: async (...args) => { state.searches.push(args); return state.response; } }, "./torrent-hash.ts": { magnetInfoHash }, "./episode-scope.ts": { matchesEpisodeFile },
    "./saved-media-types.ts": types,
    "./saved-media-store.ts": { SavedMediaError, saveMediaBatch: async (...args) => { state.writes.push(args); return args[1].length; } },
  };
  const context = { exports: {}, Date, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../modules/acquisition/saved-media-management.ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { state, client, hash, ...context.exports };
}
test("cached imports reuse account packs and cannot become uncached downloads", async () => {
  const f = fixture(), magnet = `magnet:?xt=urn:btih:${f.hash}`;
  f.state.downloads = [f.state.download];
  assert.equal((await f.importManualMagnet(magnet, f.client)).torrentId, 19); assert.equal(f.state.creates, 0);
  f.state.downloads = []; f.state.cached = false;
  await assert.rejects(f.importManualMagnet(magnet, f.client), error => error.status === 409); assert.equal(f.state.creates, 0);
  f.state.cached = true; await f.importManualMagnet(magnet, f.client); assert.equal(f.state.creates, 1);
});

test("manual searches expose cache age and provider cooldowns but recheck TorBox availability independently", async () => {
 const f = fixture(), checkedAt = Date.now() - 600_000;
 f.state.response = { results: [{ providerId: "torrentio", protocol: "native", sourceUrl: `magnet:?xt=urn:btih:${f.hash}`, title: "Extended release", size: 100 }],
   providers: [{ id: "torrentio", name: "Torrentio", status: "failed", reason: "Rate limited", resultCount: 1, cache: "stale", checkedAt, retryAt: Date.now() + 60_000, cacheMode: "shared" }] };
 const first = await f.searchManualMedia({ mediaType: "movie", tvdbId: 1 }, "extended", f.client);
 assert.equal(first.results[0].cached, true); assert.equal(first.oldestResultAt, checkedAt); assert.equal(first.staleResults, true); assert.equal(first.failedProviders, 1);
 f.state.cached = false;
 const second = await f.searchManualMedia({ mediaType: "movie", tvdbId: 1 }, "extended", f.client, true);
 assert.equal(second.results[0].cached, false); assert.equal(second.results.length, 1, "uncached candidates remain visible");
 assert.equal(f.state.cacheChecks, 2); assert.equal(f.state.searches[1][3].force, true);
 await assert.rejects(f.importManualMagnet(`magnet:?xt=urn:btih:${f.hash}`, f.client), error => error.status === 409);
 assert.equal(f.state.creates, 0, "old search results cannot bypass the cached-only import check");
});
test("movie pack saves resolve file metadata server-side and preserve one shared magnet", async () => {
  const f = fixture();
  const input = { torrentId: 19, edition: "extended", label: "Extended 1080p", makeDefault: true, mappings: [{ fileId: 0 }] };
  await f.saveManualMappings({ mediaType: "movie", tvdbId: 1 }, input, f.client);
  await f.saveManualMappings({ mediaType: "movie", tvdbId: 2 }, { ...input, edition: "theatrical", mappings: [{ fileId: 1 }] }, f.client);
  assert.equal(f.state.writes[0][0].hash, f.state.writes[1][0].hash);
  assert.equal(f.state.writes[0][1][0].file_path, "First.Movie.2020.Extended.mkv");
  assert.equal(f.state.writes[1][1][0].file_path, "Second.Movie.2022.mkv");
  assert.equal(f.state.creates, 0);
  await assert.rejects(f.saveManualMappings({ mediaType: "movie", tvdbId: 1 }, { ...input, mappings: [{ fileId: 99 }] }, f.client), error => error.status === 400);
});
test("TV saves reject invented episodes, duplicate coverage and unsafe/combined files", async () => {
  const f = fixture(), target = { mediaType: "series", tvdbId: 3 };
  const input = { torrentId: 19, edition: "unknown", label: "Show pack", makeDefault: true, mappings: [{ fileId: 0, season: 1, episode: 1 }] };
  for (const mappings of [[{ fileId: 0, season: 1, episode: 3 }], [{ fileId: 0, season: 1, episode: 1 }, { fileId: 1, season: 1, episode: 1 }], [{ fileId: 0, season: 1, episode: 1 }, { fileId: 0, season: 1, episode: 2 }]]) {
    await assert.rejects(f.saveManualMappings(target, { ...input, mappings }, f.client), error => error.status === 400);
  }
  f.state.download.files[0].streamable = false;
  await assert.rejects(f.saveManualMappings(target, input, f.client), error => error.status === 400);
  f.state.download.files[0].streamable = true; f.state.download.ready = false;
  await assert.rejects(f.saveManualMappings(target, input, f.client), error => error.status === 409);
  assert.equal(f.state.writes.length, 0);
});

test("TV suggestions sort seasons and episodes numerically before applying the review limit", async () => {
 const f = fixture();
 f.state.title.seasons = [8, 1, 7].map(season => ({ episodes: [10, 2, 1].map(episode => ({ seasonNumber: season, episodeNumber: episode, name: `${season}:${episode}`, aired: "2020-01-01" })) }));
 f.state.download.files = [{ id: 0, name: "The.Rookie.S01E01.mkv", size: 100, streamable: true }];
 const result = await f.suggestEpisodeMappings({ mediaType: "series", tvdbId: 1 }, 19);
 assert.deepEqual(Array.from(result.mappings, row => `${row.season}:${row.episode}`), ["1:1", "1:2", "1:10", "7:1", "7:2", "7:10", "8:1", "8:2", "8:10"]);
 assert.equal(result.mappings[0].fileId, 0); assert.equal(result.totalEpisodes, 9); assert.equal(f.state.writes.length, 0);
});
