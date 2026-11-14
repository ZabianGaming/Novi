import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { directFormatAllowed } from "../modules/acquisition/direct-format.ts";
import * as identity from "../modules/acquisition/release-identity.ts";
import * as episodes from "../modules/acquisition/episode-scope.ts";
import * as anime from "../modules/acquisition/anime.ts";
import { rankEligibleReleases } from "../modules/acquisition/release-selection.ts";
import { findCachedRelease } from "../modules/acquisition/cache-priority.ts";
import { downloadCompatibilityHint } from "../modules/downloads/compatibility.ts";
import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";
import { acceptsDynamicRange, dynamicRangeFileHint } from "../modules/profiles/dynamic-range.ts";

const hash = "a".repeat(40);
const input = { title: "Example", year: "2020", tvdbId: 1, mediaType: "movie", query: "Example 2020", scope: "title", directOnly: true, streamingProfile: { preset: "balanced" }, deviceProfile: { directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }] } };
const ready = { id: 1, hash, name: "Example.2020.480p.x264", ready: true, cached: true, files: [{ id: 0, name: "Example.2020.480p.x264.mp4", size: 1e8, mediaType: "video/mp4", streamable: true }] };

function fixture(downloads, cached = true, rejectedHashes = [], curatedFiles, reference) {
  const counts = { account: 0, searches: 0, cache: 0, creates: 0, policy: 0 };
  const stages = [];
  const stored = [];
  const dependencies = {
    "../deployment/profile.ts": { deploymentMode: () => "cloud" },
    "../runtime": { getRuntimeBindings: () => ({}), databaseBinding: () => null, mediaBinding: () => null },
    "../profiles/streaming-profile": { normalizeStreamingProfile: value => value, streamingFit: () => 0, nearStreamingTarget: () => Boolean(curatedFiles) },
    "./curated-torrents.ts": { lookupCuratedTorrent: async () => curatedFiles ? {
      hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: ready.name, size: 1e9, scope: 0,
    } : null },
    "./torbox-file-references.ts": {
      readTorBoxFileReference: async () => reference,
      rememberTorBoxFile: async (_input, value) => stored.push(value),
    },
    "../profiles/search-profiles": { getPlaybackQuality: async () => ({ id: "balanced", quality: 70, efficientSize: 60 }) },
    "../playback/settings.ts": { loadPlaybackSettings: async () => { counts.policy++; return { preferConservativeFormats: false }; } },
    "./version-store": { versionItemKey: () => rejectedHashes.length ? "item" : null, versionAccountScope: async () => "scope", readVersions: async () => rejectedHashes.map(hash => ({ hash, rejected: true })) },
    "./direct-format": { directFormatAllowed }, "./release-identity": identity,
    "./episode-scope.ts": episodes, "./anime.ts": anime,
    "./release-match": { hasPlausibleMediaIntent: () => true },
    "./release-language": { acceptsPlaybackLanguage: () => true },
    "./playback-profile": { isBrowserCompatibleName: () => true },
    "../downloads/compatibility.ts": { downloadCompatibilityHint },
    "../profiles/dynamic-range.ts": { dynamicRangeFileHint, acceptsDynamicRange },
    "./release-selection": { rankEligibleReleases }, "./cache-priority": { findCachedRelease },
    "./torrent-hash.ts": { magnetInfoHash }, "./cloud-queue.ts": { assertQueueLease: async () => {} },
    "./prepared-search": { searchWatchReleases: async (_input, _query, _prepare, onSearch) => {
      counts.searches++; onSearch?.();
      return { results: [{ providerId: "fixture", providerName: "Fixture", protocol: "native", resultId: "one", title: "Example.2020.720p.x264", size: 1e9, categories: [], sourceUrl: `magnet:?xt=urn:btih:${hash}` }] };
    } },
    "../torbox/client": { TorBoxClientError: class extends Error {}, TorBoxClient: class {
      async supportsWebStreaming() { return false; }
      async listDownloads() { counts.account++; return downloads; }
      async getDownload(id) { return downloads.find(download => download.id === id) ?? null; }
      async cachedHashes(hashes) { counts.cache++; return new Set(cached ? hashes : []); }
      async cachedFiles() { return new Map([[hash, curatedFiles]]); }
      async createTorrent(_magnet, cachedOnly) { counts.creates++; assert.equal(cachedOnly, cached); return { jobId: "99", detail: "Prepared" }; }
    } },
  };
  const context = { exports: {}, require: name => dependencies[name] ?? {} };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../modules/acquisition/service.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { counts, stages, stored, start: options => context.exports.startWatch({ ...input, ...options }, stage => stages.push(stage)), inspect: () => context.exports.inspectTorBoxWatch(input) };
}

test("saved TorBox references bypass account listing, repair file IDs, and fall back when the torrent is gone", async () => {
  const valid = fixture([ready], true, [], undefined, { hash, torrent_id: 1, file_id: 0 });
  assert.equal((await valid.start()).streamHref, "/watch/1/0");
  assert.equal((await valid.inspect()).streamHref, "/watch/1/0");
  assert.equal(valid.counts.account, 0);
  assert.equal(valid.stored.length, 0);

  const changedFile = fixture([ready], true, [], undefined, { hash, torrent_id: 1, file_id: 4 });
  assert.equal((await changedFile.start()).streamHref, "/watch/1/0");
  assert.equal(changedFile.counts.account, 0);
  assert.equal(changedFile.stored[0].file_id, 0);

  const removed = fixture([ready], true, [], undefined, { hash, torrent_id: 9, file_id: 0 });
  assert.equal((await removed.start()).streamHref, "/watch/1/0");
  assert.equal(removed.counts.account, 1);
  assert.equal(removed.stored[0].torrent_id, 1);
});

test("a verified curated file skips live search while a wrong file falls back", async () => {
  const verified = fixture([], true, [], ready.files);
  assert.equal((await verified.start()).detail, "Preparing a saved TorBox release.");
  assert.equal(verified.counts.searches, 0);
  const wrong = fixture([], true, [], [{ ...ready.files[0], name: "Different.Movie.2020.720p.x264.mp4" }]);
  assert.equal((await wrong.start()).detail, "Using a cached TorBox release: Example.2020.720p.x264. Preparing playback…");
  assert.equal(wrong.counts.searches, 1);
});

test("a playable account copy starts immediately even outside the soft size/quality target", async () => {
  const f = fixture([ready]);
  assert.equal((await f.start()).streamHref, "/watch/1/0");
  assert.deepEqual(f.stages, ["account"]);
  assert.deepEqual(f.counts, { account: 1, searches: 0, cache: 0, creates: 0, policy: 1 });
  assert.equal((await f.inspect()).state, "ready", "legacy lookup agrees with the foreground path");
});

test("an account miss reads metadata once, then reports actual search, cache check and preparation", async () => {
  const f = fixture([]);
  assert.equal((await f.start()).jobId, "99");
  assert.deepEqual(f.stages, ["account", "releases", "indexers", "cache", "prepare"]);
  assert.deepEqual(f.counts, { account: 1, searches: 1, cache: 1, creates: 1, policy: 1 });
});

test("existing-copy priority retains title, container, codec, episode and exclusion checks", async () => {
  for (const [download, options] of [
    [{ ...ready, name: "Other.2020", files: [{ ...ready.files[0], name: "Other.2020.mp4" }] }, {}],
    [{ ...ready, files: [{ ...ready.files[0], name: "Example.2020.mkv" }] }, {}],
    [{ ...ready, files: [{ ...ready.files[0], name: "Example.2020.HEVC.mp4" }] }, {}],
    [ready, { excludedSources: ["/watch/1/0"] }],
    [{ ...ready, name: "Example.S05", files: [{ ...ready.files[0], name: "Example.S05E13.mp4" }] }, { mediaType: "series", season: 5, episode: 12, query: "Example S05E12" }],
  ]) {
    const f = fixture([download]);
    try { assert.notEqual((await f.start(options)).state, "ready"); } catch (error) { assert.equal(error.code, "no_acquisition_candidate"); }
    assert.equal(f.counts.account, 1);
    assert.equal(f.counts.searches, 1);
  }
});

test("a preparing download survives a failed cached-alternative search without an uncached submission", async () => {
  const f = fixture([{ ...ready, ready: false, progress: 0.4 }], false);
  const result = await f.start();
  assert.equal(result.state, "preparing"); assert.equal(result.jobId, "1");
  assert.equal(f.counts.account, 1); assert.equal(f.counts.creates, 0);
  assert.ok(!f.stages.includes("prepare"));
});

test("ready-first selection never revives a rejected version or violates an SDR preference", async () => {
  const rejected = fixture([ready], true, [hash]);
  await assert.rejects(rejected.start(), error => error.code === "no_acquisition_candidate");
  assert.equal(rejected.counts.creates, 0);
  const hdr = fixture([{ ...ready, name: "Example.2020.HDR10", files: [{ ...ready.files[0], name: "Example.2020.HDR10.mp4" }] }]);
  await assert.rejects(hdr.start({ hdrCapabilities: {}, streamingProfile: { preset: "balanced", hdrPreference: "sdr" } }), error => error.code === "no_acquisition_candidate");
  assert.equal(hdr.counts.searches, 1);
});
