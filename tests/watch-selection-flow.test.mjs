import * as searchAvailability from "../modules/acquisition/search-availability.ts";
import * as savedMediaTypes from "../modules/acquisition/saved-media-types.ts";
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { directFormatAllowed, videoCodecHint } from "../modules/acquisition/direct-format.ts";
import * as identity from "../modules/acquisition/release-identity.ts";
import * as episodes from "../modules/acquisition/episode-scope.ts";
import * as anime from "../modules/acquisition/anime.ts";
import { isUnwantedFor, rankEligibleReleases } from "../modules/acquisition/release-selection.ts";
import { findCachedRelease } from "../modules/acquisition/cache-priority.ts";
import { PreparationCache } from "../modules/acquisition/preparation-cache.ts";
import { downloadCompatibilityHint } from "../modules/downloads/compatibility.ts";
import { magnetInfoHash } from "../modules/acquisition/torrent-hash.ts";
import { acceptsDynamicRange, dynamicRangeFileHint } from "../modules/profiles/dynamic-range.ts";
import * as streamingProfile from "../modules/profiles/streaming-profile.ts";
import * as titleAliases from "../modules/acquisition/title-aliases.ts";

class SavedMediaError extends Error { constructor(missingMigration) { super("Storage unavailable"); this.missingMigration = missingMigration; } }
const hash = "a".repeat(40);
const input = { title: "Example", year: "2020", tvdbId: 1, mediaType: "movie", query: "Example 2020", scope: "title", directOnly: true, streamingProfile: { preset: "balanced" }, deviceProfile: { directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"] }] } };
const ready = { id: 1, hash, name: "Example.2020.480p.x264", ready: true, cached: true, files: [{ id: 0, name: "Example.2020.480p.x264.mp4", size: 1e8, mediaType: "video/mp4", streamable: true }] };

function fixture(downloads, cached = true, rejectedHashes = [], curatedFiles, reference, library, discovery) {
  const counts = { account: 0, searches: 0, cache: 0, creates: 0, policy: 0 };
  const stages = [];
  const stored = [];
  const added = [];
  const superseded = [];
  const checks = [];
  const queries = [];
  const packs = [];
  const background = [];
  const dependencies = {
    "./saved-media-types.ts": savedMediaTypes,
    "./saved-media-store.ts": { SavedMediaError, listSavedMedia: async (_target, id) => {
      if (library?.error) throw library.error;
      const versions = library?.versions ?? [];
      return { ...library, versions: id ? versions.filter(version => version.id === id) : versions };
    } },
    "../deployment/server-store.ts": { serverStoreConfigured: () => true },
    "../profiles/streaming-profile": discovery?.realRules ? streamingProfile : { STREAMING_PRESETS: ["compact", "balanced", "cinema"].map(id => ({ id })), normalizeStreamingProfile: value => value, streamingFit: () => 0, nearStreamingTarget: () => Boolean(curatedFiles || discovery?.seasonPack), acceptableSavedFile: (title, size, _profile, context) => discovery?.acceptSaved ? discovery.acceptSaved(title, size, context) : Boolean(curatedFiles || discovery?.seasonPack),
      savedFileLevel: (title, size, _profile, context) => (discovery?.acceptSaved ? discovery.acceptSaved(title, size, context) : Boolean(curatedFiles || discovery?.seasonPack)) ? "good" : null },
    "./curated-torrents.ts": { recordCurationCheck: async (_input, scope, preset) => { checks.push([scope, preset]); }, promoteCuratedTorrent: async () => {}, replacedCuratedHashes: async () => [], lookupCuratedTorrent: async (_input, preset) => discovery?.saved?.[preset] ?? (curatedFiles ? {
      hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: ready.name, size: 1e9, scope: 0,
    } : null), publishPreparedSeasonPack: async (_input, preset, coverage, release) => packs.push({ preset, coverage: [...coverage], release }) },
    "./link-workflow-binding.ts": { requestLinkSearch: async params => { background.push(params); return discovery?.background ?? "unavailable"; } },
    "./added-torrents.ts": { recordAddedTorrent: async (job, source, purpose) => added.push({ jobId: job.jobId, ...source, purpose }), markSupersededTorrents: async ids => superseded.push(...ids) },
    "./torbox-file-references.ts": {
      readTorBoxFileReference: async () => reference,
      rememberTorBoxFile: async (_input, value) => stored.push(value),
      writeTorBoxFileReferences: async rows => stored.push(...rows),
    },
    "../profiles/search-profiles": { getPlaybackQuality: async () => ({ id: "balanced", quality: 70, efficientSize: 60 }) },
    "../playback/settings.ts": { loadPlaybackSettings: async () => { counts.policy++; return { preferConservativeFormats: false }; } },
    "./version-store": { versionItemKey: ({ episode }) => discovery?.seasonPack ? `episode-${episode}` : rejectedHashes.length || library ? "item" : null, versionAccountScope: async () => "scope", readVersions: async () => rejectedHashes.map(hash => ({ hash, rejected: true })), saveVersions: async () => {} },
    "./search-availability.ts": searchAvailability, "./direct-format": { directFormatAllowed, videoCodecHint }, "./release-identity": identity,
    "./episode-scope.ts": episodes, "./anime.ts": anime,
    "./release-match": { hasPlausibleMediaIntent: () => true },
    "./release-language": { acceptsPlaybackLanguage: () => true },
    "./playback-profile": { demotedForLanguage: () => false, isBrowserCompatibleName: () => true, candidateScore: () => 50 },
    "./preparation-cache": { PreparationCache },
    "../downloads/compatibility.ts": { downloadCompatibilityHint },
    "../profiles/dynamic-range.ts": { dynamicRangeFileHint, acceptsDynamicRange },
    "./release-selection": { isUnwantedFor, rankEligibleReleases }, "./cache-priority": { findCachedRelease },
    "../indexers/native": { resolveNativeSource: discovery?.resolveSource },
    "./torrent-hash.ts": { magnetInfoHash },
    "./title-aliases.ts": titleAliases, "./prepared-search": { searchWatchReleases: async (_input, query, _prepare, onSearch, scope, _reuse, onResults) => {
      counts.searches++; onSearch?.();
      queries.push([query, scope]);
      if (discovery) {
        if (!scope && discovery.publish) await discovery.publish(onResults);
        return { results: discovery.results[scope ?? "exact"] ?? [], providers: discovery.providers ?? [] };
      }
      return { results: [{ providerId: "fixture", providerName: "Fixture", protocol: "native", resultId: "one", title: "Example.2020.720p.x264", size: 1e9, categories: [], sourceUrl: `magnet:?xt=urn:btih:${hash}` }] };
    } },
    "../torbox/client": { TorBoxClientError: class extends Error {}, TorBoxClient: class {
      async supportsWebStreaming() { return library?.providerStreaming ?? false; }
      async listDownloads() { counts.account++; return downloads; }
      async getDownload(id, timeoutMs) {
        if (library?.providerError) throw library.providerError;
        if (discovery?.prepared?.id === id) { assert.equal(timeoutMs, 1000); return discovery.prepared; }
        return downloads.find(download => download.id === id) ?? null;
      }
      async cachedHashes(hashes) { counts.cache++; return new Set(cached ? hashes : []); }
      async cachedFiles(hashes, _list, timeoutMs) {
        discovery?.fileChecks?.push({ hashes, timeoutMs });
        if (typeof discovery?.files === "function") return discovery.files(hashes, timeoutMs);
        return discovery?.files ?? new Map(cached ? hashes.map(value => [value, curatedFiles ?? ready.files]) : []);
      }
      async createTorrent(_magnet, cachedOnly) { counts.creates++; assert.equal(cachedOnly, cached); return { jobId: "99", detail: "Prepared" }; }
    } },
  };
  const context = { exports: {}, AbortSignal, process: { env: {} }, require: name => dependencies[name] ?? {} };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../modules/acquisition/service.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { background, counts, stages, stored, added, superseded, checks, queries, packs, exports: context.exports, start: (options, next) => context.exports.startWatch({ ...input, ...options }, stage => stages.push(stage), next), prepare: () => context.exports.prepareWatchBackups(input), inspect: () => context.exports.inspectTorBoxWatch(input) };
}

const nextEpisode = { ...input, mediaType: "series", season: 1, episode: 2, query: "Example S01E02", year: null };
const magnet = (title, digit) => ({ providerId: "fixture", providerName: "Fixture", protocol: "native", resultId: digit,
  title, size: 1e9, categories: [], sourceUrl: `magnet:?xt=urn:btih:${digit.repeat(40)}` });

test("Watch Now starts one early cache lookup and reuses it after all providers finish", async () => {
  const release = magnet("Example.2020.720p.x264", "a");
  const fileChecks = [];
  const f = fixture([], true, [], undefined, undefined, undefined, {
    results: { exact: [release] }, fileChecks,
    publish: async notify => {
      notify([magnet("Wrong Movie.2020.720p.x264", "b")]);
      assert.equal(fileChecks.length, 0);
      notify([release]);
      assert.equal(fileChecks.length, 1, "TorBox starts before discovery finishes");
      notify([release]);
    },
  });
  assert.equal((await f.start()).jobId, "99");
  assert.deepEqual(fileChecks.map(check => [Array.from(check.hashes), check.timeoutMs]), [[[hash], 1500]]);
  assert.equal(f.counts.cache, 0, "file metadata already confirms the hash is cached");
  const recheck = [];
  const changingCache = fixture([], true, [], undefined, undefined, undefined, {
    results: { exact: [release] }, fileChecks: recheck,
    publish: async notify => notify([release]),
    files: (_hashes, timeoutMs) => timeoutMs ? new Map() : new Map([[hash, ready.files]]),
  });
  assert.equal((await changingCache.start()).jobId, "99");
  assert.deepEqual(recheck.map(check => check.timeoutMs), [1500, undefined]);
});

test("an unavailable indexer source is tried once before Watch Now uses the next usable magnet", async () => {
  const failed = { ...magnet("Example.2020.720p.x264", "b"), sourceUrl: "https://fixture.test/unavailable", seeders: 100 };
  const fallback = magnet("Example.2020.720p.x264", "c");
  const attempts = [];
  const f = fixture([], false, [], undefined, undefined, undefined, {
    results: { exact: [failed, fallback] },
    resolveSource: async (_provider, sourceUrl) => { attempts.push(sourceUrl); throw new Error("Indexer unavailable"); },
  });
  assert.equal((await f.start()).jobId, "99");
  assert.deepEqual(attempts, [failed.sourceUrl]);
  assert.deepEqual(f.added.map(add => add.hash), ["c".repeat(40)]);
});

test("Watch Now skips an incompatible cached file and returns the ready replacement without polling", async () => {
  const incompatible = magnet("Example.2020.720p.x264", "b");
  const compatible = magnet("Example.2020.720p.x264", "c");
  const prepared = { ...ready, id: 99, hash: "c".repeat(40) };
  const discovery = {
    results: { exact: [incompatible, compatible] },
    files: new Map([["b".repeat(40), [{ ...ready.files[0], name: "Example.2020.720p.HEVC.mkv" }]], [prepared.hash, ready.files]]),
    prepared,
  };
  const verified = fixture([], true, [], undefined, undefined, undefined, discovery);
  assert.equal((await verified.start()).streamHref, "/watch/99/0");
  assert.deepEqual(verified.added.map(add => add.hash), [prepared.hash]);
  assert.equal(verified.stored[0].hash, prepared.hash);
  const differentHash = fixture([], true, [], undefined, undefined, undefined, { ...discovery, prepared: { ...prepared, hash } });
  assert.equal((await differentHash.start()).state, "preparing");
  assert.equal(differentHash.stored.length, 0);
});

test("Watch Now prefers a cached file needing only a remux over one needing video conversion", async () => {
  const transcode = magnet("Example.2020.720p.WEBRip", "b");
  const remux = magnet("Example.2020.720p.WEBRip", "c");
  const library = { versions: [], defaultEdition: null, providerStreaming: true };
  const deviceProfile = { directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"], audioCodecs: ["aac"] }] };
  const files = new Map([
    ["b".repeat(40), [{ ...ready.files[0], name: "Example.2020.720p.x265.mp4" }]],
    ["c".repeat(40), [{ ...ready.files[0], name: "Example.2020.720p.x264.mkv" }]],
  ]);
  const both = fixture([], true, [], undefined, undefined, library, { results: { exact: [transcode, remux] }, files });
  assert.equal((await both.start({ deviceProfile })).jobId, "99");
  assert.deepEqual(both.added.map(row => row.hash), ["c".repeat(40)]);
  const onlyTranscode = fixture([], true, [], undefined, undefined, library, { results: { exact: [transcode] }, files });
  assert.equal((await onlyTranscode.start({ deviceProfile })).jobId, "99");
  assert.deepEqual(onlyTranscode.added.map(row => row.hash), ["b".repeat(40)]);
});

test("Watch Now broadens a miss and only adds the cached pack containing the requested file", async t => {
  const wrong = magnet("Greys.Anatomy.S01.1080p", "b");
  for (const [title, filename] of [
    ["Greys Anatomy S01-S18 1080p WEBRip", "Greys.Anatomy.S01E01.mp4"],
    ["Greys_Anatomy_All_Seasons_1080p", "Grey.s.Anatomy.S01E01.mp4"],
  ]) {
    await t.test(title, async () => {
      const f = fixture([], true, [], undefined, undefined, undefined, {
        results: { season: [wrong], series: [magnet(title, "c")] },
        files: new Map([["b".repeat(40), [{ ...ready.files[0], name: "Greys.Anatomy.The.B.Team.S01E01.mp4" }]],
          ["c".repeat(40), [{ ...ready.files[0], name: filename }]]]),
      });
      const pilot = { ...nextEpisode, title: "Grey’s Anatomy", episode: 1, query: "Grey’s Anatomy S01E01" };
      assert.equal((await f.start(pilot)).jobId, "99");
      assert.deepEqual(f.queries, [["Grey’s Anatomy S01E01", undefined], ["Grey’s Anatomy S01", "season"], ["Grey’s Anatomy", "series"]]);
      assert.equal(f.counts.creates, 1);
      assert.equal(f.added[0].hash, "c".repeat(40));
    });
  }
});

test("next-episode preparation reuses the current pack and adds an exact uncached episode when needed", async () => {
  const pack = { ...ready, name: "Example.Complete.Series.1080p", files: [{ ...ready.files[0], name: "S01E02.mp4" }] };
  const reuse = fixture([pack]);
  assert.equal((await reuse.start(nextEpisode, { nextEpisode: true, currentTorrentId: pack.id })).streamHref, "/watch/1/0");
  assert.equal(reuse.counts.account, 0);
  assert.equal(reuse.counts.creates, 0);
  assert.equal(reuse.stored[0].file_id, 0);
  const missing = fixture([], false, [], undefined, undefined, undefined, { results: { exact: [magnet("Example.S01E02.1080p", "a")] } });
  assert.equal((await missing.start(nextEpisode, { nextEpisode: true })).state, "preparing");
  assert.equal(missing.counts.creates, 1);
});

test("next-episode preparation skips a cached candidate that contains the wrong file", async () => {
  const f = fixture([], true, [], undefined, undefined, undefined, {
    results: { exact: [magnet("Example.S01E02.1080p", "a")] },
    files: new Map([[hash, [{ ...ready.files[0], name: "Example.S01E03.mp4" }]]]),
  });
  await assert.rejects(f.start(nextEpisode, { nextEpisode: true }), error => error.code === "no_compatible_candidate");
  assert.equal(f.counts.creates, 0);
});

test("next-episode preparation keeps the ready single and leaves packs to the background pack finder", async () => {
  const packHash = "b".repeat(40);
  const release = magnet("Example.S01.COMPLETE.1080p.x264", "b");
  const files = [1, 2, 3].map(id => ({ ...ready.files[0], id, name: `Example.S01E0${id}.1080p.x264.mp4` }));
  const single = { ...ready, name: "Example.S01E02.1080p.x264", files: [files[1]] };
  const discovery = { results: { season: [release] }, files: new Map([[packHash, files]]) };
  const f = fixture([single], true, [], undefined, undefined, undefined, discovery);
  assert.equal((await f.start(nextEpisode, { nextEpisode: true })).streamHref, "/watch/1/2");
  assert.equal(f.counts.searches, 0);
  assert.equal(f.counts.creates, 0);
  assert.deepEqual(f.superseded, []);
});

test("next-episode preparation remembers a ready TorBox file only for the submitted hash", async () => {
  const release = magnet("Example.S01E02.1080p", "a");
  const files = [{ ...ready.files[0], name: "Example.S01E02.mp4" }];
  const setup = { results: { exact: [release] }, files: new Map([[hash, files]]) };
  const prepared = { ...ready, id: 99, name: release.title, files };
  const match = fixture([], true, [], undefined, undefined, undefined, { ...setup, prepared });
  assert.equal((await match.start(nextEpisode, { nextEpisode: true })).streamHref, "/watch/99/0");
  assert.equal(match.stored[0].torrent_id, 99);
  const mismatch = fixture([], true, [], undefined, undefined, undefined, { ...setup, prepared: { ...prepared, hash: "b".repeat(40) } });
  assert.equal((await mismatch.start(nextEpisode, { nextEpisode: true })).state, "preparing");
  assert.equal(mismatch.stored.length, 0);
});

test("named movie defaults beat other saved encodings and use the manual attempt path", async () => {
 const optional = { id: "optional", edition: "theatrical", hash, torrent_id: 1, file_path: ready.files[0].name, file_size: ready.files[0].size, label: "Optional copy" };
 const selected = { ...ready, id: 2, hash: "b".repeat(40), name: "Example.2020.2160p.x265.10bit.HDR", files: [{ ...ready.files[0], name: "Example.2020.2160p.x265.10bit.HDR.mkv" }] };
 const preferred = { ...optional, id: "preferred", hash: selected.hash, torrent_id: 2, file_path: selected.files[0].name, label: "My known-good copy" };
 const library = { versions: [optional, preferred], defaultEdition: "theatrical", defaultVersionId: preferred.id, defaultSourceHash: preferred.hash };
 const f = fixture([ready, selected], true, [], undefined, undefined, library);
 assert.equal((await f.start()).streamHref, "/watch/2/0?manual=1");
 assert.equal(f.counts.account, 0); assert.equal(f.counts.searches, 0);
 const missing = fixture([ready], true, [], undefined, undefined, library);
 assert.equal((await missing.start()).streamHref, "/watch/1/0");
 assert.equal(library.defaultVersionId, "preferred", "temporary failure does not clear the preference");
});

test("TV defaults select a pack by source for the requested episode, without pinning its representative file", async () => {
 const current = { ...ready, id: 2, hash: "b".repeat(40), name: "Show.S01.COMPLETE", files: [{ ...ready.files[0], id: 4, name: "Show.S01E02.x265.10bit.mkv" }] };
 const version = { id: "episode-two", edition: "unknown", hash: current.hash, torrent_id: 2, file_path: current.files[0].name, file_size: current.files[0].size, label: "Season 1" };
 const f = fixture([current], true, [], undefined, undefined, { versions: [version], defaultEdition: "unknown", defaultVersionId: "episode-one", defaultSourceHash: current.hash });
 assert.equal((await f.start({ mediaType: "series", season: 1, episode: 2 })).streamHref, "/watch/2/4?manual=1");
 assert.equal(f.counts.searches, 0);
});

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
  assert.deepEqual(verified.checks.map(([scope]) => scope), [0], "a verified saved link is dated for the Curator");
  const wrongFile = { ...ready.files[0], name: "Different.Movie.2020.720p.x264.mp4" };
  const alternative = magnet("Example.2020.720p.x264", "b");
  const wrong = fixture([], true, [], [wrongFile], undefined, undefined, {
    results: { exact: [alternative] }, files: new Map([[hash, [wrongFile]], ["b".repeat(40), ready.files]]),
  });
  assert.equal((await wrong.start()).detail, "Using a cached TorBox release: Example.2020.720p.x264. Preparing playback…");
  assert.equal(wrong.counts.searches, 1);
});

test("every level the Curator may save plays without a search; only a copy over the limit waits for one", async () => {
  const play = async (label, size) => {
    const file = { ...ready.files[0], name: `Example.2020.${label}.x264.mp4`, size: size * 1e9 };
    const saved = { hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: `Example.2020.${label}.x264`, size: file.size, scope: 0 };
    const f = fixture([], true, [], [file], undefined, undefined, { realRules: true, saved: { balanced: saved }, results: { exact: [] } });
    const state = await f.start({ runtimeMinutes: 120, streamingProfile: streamingProfile.DEFAULT_STREAMING_PROFILE });
    return [state.detail, f.counts.searches > 0];
  };
  for (const [label, size] of [["1080p", 2], ["1080p", 5.9], ["720p", 2], ["WEB", 1]]) {
    assert.deepEqual(await play(label, size), ["Preparing a saved TorBox release.", false], `${label} ${size}`);
  }
  assert.deepEqual(await play("1080p", 7), ["Preparing a saved TorBox release.", true], "still better than an error");
});

test("a show's manual link plays whatever edition it was saved under", async () => {
  const name = "Example.S01E02.1080p.x264.mp4";
  const download = { ...ready, name: "Example.S01.1080p.x264", files: [{ ...ready.files[0], name }] };
  for (const edition of ["unknown", "theatrical", "unrated"]) {
    const version = { ...manualVersion, media_type: "series", edition, file_path: name, label: edition };
    const f = fixture([download], true, [], undefined, undefined, { versions: [version], defaultEdition: null });
    assert.equal((await f.start(nextEpisode)).releaseTitle, edition);
  }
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
  assert.deepEqual(f.stages, ["account", "releases", "indexers", "cache", "cache", "prepare"]);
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
    assert.equal(f.counts.searches, options.mediaType === "series" ? 3 : 1);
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


const manualVersion = { id: "11111111-1111-1111-1111-111111111111", media_type: "movie", tvdb_id: 1, edition: "theatrical", label: "Chosen movie", hash, file_path: ready.files[0].name, file_size: ready.files[0].size, torrent_id: 1, file_id: 0 };
test("a manual default bypasses remembered files and account ranking, with no indexer search", async () => {
  const f = fixture([ready], true, [], undefined, { hash, torrent_id: 99, file_id: 0 }, { versions: [manualVersion], defaultEdition: "theatrical" });
  const result = await f.start();
  assert.equal(result.streamHref, "/watch/1/0");
  assert.equal(result.releaseTitle, "Chosen movie");
  assert.equal(f.counts.account, 0); assert.equal(f.counts.searches, 0);
});
test("an explicit manual version fails without silently searching or changing editions", async () => {
  const f = fixture([], true, [], undefined, undefined, { versions: [manualVersion], defaultEdition: null });
  await assert.rejects(f.start({ savedVersionId: manualVersion.id }), error => error.code === "saved_version_torrent_missing");
  assert.equal(f.counts.searches, 0); assert.equal(f.counts.creates, 0);
});
test("an unavailable preferred standard source falls back without deleting its mapping", async () => {
  const missing = { ...manualVersion, torrent_id: 99 };
  const library = { versions: [missing], defaultEdition: "theatrical" };
  const f = fixture([ready], true, [], undefined, undefined, library);
  assert.equal((await f.start()).streamHref, "/watch/1/0");
  assert.equal(library.versions[0].torrent_id, 99);
});
test("an unavailable preferred extended cut cannot fall back to the theatrical release", async () => {
  const f = fixture([], true, [], undefined, undefined, { versions: [{ ...manualVersion, edition: "extended" }], defaultEdition: "extended" });
  await assert.rejects(f.start(), error => error.code === "no_acquisition_candidate");
  assert.equal(f.counts.searches, 1); assert.equal(f.counts.creates, 0);
});

test("a saved default suppresses speculative backup searches", async () => {
 const f = fixture([ready], true, [], undefined, undefined, { versions: [manualVersion], defaultEdition: "theatrical" });
 await f.prepare(); assert.equal(f.counts.account, 0); assert.equal(f.counts.searches, 0); assert.equal(f.counts.creates, 0);
});
test("backup preparation skips indexers for a verified file reference or playable account copy", async () => {
  const emptyLibrary = { versions: [], defaultEdition: null };
  const saved = fixture([ready], true, [], undefined, { hash, torrent_id: ready.id, file_id: 0 }, emptyLibrary);
  await saved.prepare();
  assert.deepEqual(saved.counts, { account: 0, searches: 0, cache: 0, creates: 0, policy: 1 });
  const stale = { hash, torrent_id: 9, file_id: 0 };
  const account = fixture([ready], true, [], undefined, stale, emptyLibrary);
  await account.prepare();
  assert.deepEqual(account.counts, { account: 1, searches: 0, cache: 0, creates: 0, policy: 1 });
  const missing = fixture([], true, [], undefined, stale, emptyLibrary, { results: {} });
  await missing.prepare();
  assert.equal(missing.counts.searches, 1);
  assert.equal(missing.counts.creates, 0);
});
test("unmapped new episodes use discovery instead of inheriting another pack file", async () => {
 const pack = { ...ready, name: "Example.S01", files: [{ ...ready.files[0], name: "Example.S01E01.mp4" }] };
 const f = fixture([pack], true, [], undefined, undefined, { versions: [], defaultEdition: "unknown" });
 await assert.rejects(f.start({ mediaType: "series", season: 1, episode: 3, query: "Example S01E03" }), error => error.code === "no_acquisition_candidate");
 assert.equal(f.counts.searches, 3); assert.equal(f.counts.creates, 0);
});

test("an unapplied additive migration preserves ordinary playback; a preference outage does not ignore defaults", async () => {
 const missing = fixture([ready], true, [], undefined, undefined, { error: new SavedMediaError(true) });
 assert.equal((await missing.start()).streamHref, "/watch/1/0");
 const outage = fixture([ready], true, [], undefined, undefined, { error: new SavedMediaError(false) });
 await assert.rejects(outage.start(), error => error.code === "saved_version_unavailable" && error.status === 503);
 assert.equal(outage.counts.account, 0); assert.equal(outage.counts.searches, 0);
});


test("an explicit edition uses its manual pick regardless of the ordinary Watch preference", async () => {
 const extended = { ...manualVersion, edition: "extended", label: "Manual extended" };
 const other = { ...ready, id: 2, hash: "b".repeat(40) };
 const library = { versions: [extended], defaultEdition: "theatrical" };
 const f = fixture([other, ready], true, [], undefined, { hash: other.hash, torrent_id: 2, file_id: 0 }, library);
 assert.equal((await f.start({ edition: "extended" })).releaseTitle, "Manual extended");
 assert.equal(f.counts.account, 0); assert.equal(f.counts.searches, 0); assert.equal(library.defaultEdition, "theatrical");
});
test("saving only an optional Extended source never makes it the ordinary movie default", async () => {
 const extended = { ...manualVersion, edition: "extended" };
 const standard = { ...ready, id: 2, hash: "b".repeat(40) };
 const f = fixture([ready, standard], true, [], undefined, undefined, { versions: [extended], defaultEdition: null });
 assert.equal((await f.start()).streamHref, "/watch/2/0");
 assert.equal((await f.start({ edition: "extended" })).streamHref, "/watch/1/0");
});
test("explicit Standard overrides a preferred Extended edition and tries saved Standard first", async () => {
 const standard = { ...manualVersion, label: "Manual standard" };
 const f = fixture([ready], true, [], undefined, undefined, { versions: [standard], defaultEdition: "extended" });
 assert.equal((await f.start({ edition: "theatrical" })).releaseTitle, "Manual standard"); assert.equal(f.counts.searches, 0);
});
test("the ordinary Standard edition automatically uses its saved source without a preference setting", async () => {
 const f = fixture([ready], true, [], undefined, undefined, { versions: [manualVersion], defaultEdition: null });
 assert.equal((await f.start()).releaseTitle, "Chosen movie"); assert.equal(f.counts.account, 0);
});

test("an unavailable explicit Extended mapping falls back to another Extended source, never Standard", async () => {
 const extended = { ...ready, id: 2, hash: "b".repeat(40), name: "Example.2020.Extended.480p.x264", files: [{ ...ready.files[0], name: "Example.2020.Extended.480p.x264.mp4" }] };
 const mapping = { ...manualVersion, hash: "c".repeat(40), edition: "extended", torrent_id: 99 };
 const f = fixture([ready, extended], true, [], undefined, undefined, { versions: [mapping], defaultEdition: null });
 assert.equal((await f.start({ edition: "extended" })).streamHref, "/watch/2/0");
 assert.equal(f.counts.searches, 0); assert.equal(mapping.torrent_id, 99);
});

test("an unsaved explicit Extended request rejects standard search results", async () => {
 const f = fixture([ready], true, [], undefined, undefined, { versions: [], defaultEdition: null });
 await assert.rejects(f.start({ edition: "extended" }), error => error.code === "no_acquisition_candidate");
 assert.equal(f.counts.searches, 1); assert.equal(f.counts.creates, 0);
});

test("a saved MKV with an accompanying text file plays through an eligible provider conversion path", async () => {
 const name = "Example.2020.EXTENDED.1080p.x265.mkv";
 const movie = { ...ready.files[0], name };
 const torrent = { ...ready, name, files: [movie, { id: 1, name: "readme.txt", size: 400, streamable: false }] };
 const version = { ...manualVersion, edition: "extended", file_path: name };
 const f = fixture([torrent], true, [], undefined, undefined, { versions: [version], defaultEdition: null, providerStreaming: true });
 const result = await f.start({ savedVersionId: version.id, deviceProfile: { directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"], audioCodecs: ["aac"] }] } });
 assert.equal(result.streamHref, "/watch/1/0?manual=1"); assert.equal(f.counts.searches, 0); assert.equal(f.counts.creates, 0);
});

test("explicit LOTR 10-bit selections attempt playback while automatic edition picks keep format/HDR gates", async () => {
 const prefix = "The.Lord.of.the.Rings.The.Fellowship.of.the.Ring.2001.EXTENDED.";
 for (const suffix of ["2160p.UHD.BluRay.x265.10bit.HDR.TrueHD.7.1.Atmos-RARBG.mkv", "1080p.BluRay.DDP5.1.x265.10bit-GalaxyRG265.mkv"]) {
  const name = prefix + suffix;
  const movie = { ...ready.files[0], name };
  const torrent = { ...ready, name, files: [movie, { id: 1, name: "readme.txt", size: 400, streamable: false }] };
  const version = { ...manualVersion, edition: "extended", file_path: name };
  const f = fixture([torrent], true, [], undefined, undefined, { versions: [version], defaultEdition: "extended", providerStreaming: true });
  const options = { deviceProfile: { directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264"], audioCodecs: ["aac"] }] }, hdrCapabilities: { supportsHdr10: false } };
  assert.equal((await f.start({ ...options, savedVersionId: version.id })).streamHref, "/watch/1/0?manual=1");
  assert.equal(f.counts.searches, 0); assert.equal(f.counts.creates, 0);
  await assert.rejects(f.start(options), error => error.code === "no_acquisition_candidate");
 }
});

test("an HEVC-capable device can select a saved 1080p 10-bit MKV for provider remuxing", async () => {
 const name = "The.Lord.of.the.Rings.The.Fellowship.of.the.Ring.2001.EXTENDED.1080p.BluRay.DDP5.1.x265.10bit-GalaxyRG265.mkv";
 const torrent = { ...ready, name, files: [{ ...ready.files[0], name }, { id: 1, name: "readme.txt", size: 400, streamable: false }] };
 const version = { ...manualVersion, edition: "extended", file_path: name };
 const f = fixture([torrent], true, [], undefined, undefined, { versions: [version], defaultEdition: null, providerStreaming: true });
 const result = await f.start({ savedVersionId: version.id, deviceProfile: { directPlayProfiles: [{ container: ["mp4"], videoCodecs: ["h264", "hevc"], audioCodecs: ["aac"] }] } });
 assert.equal(result.streamHref, "/watch/1/0?manual=1");
});

test("exact saved selections distinguish unready torrents, changed file mappings and provider failures", async () => {
 const unready = fixture([{ ...ready, ready: false }], true, [], undefined, undefined, { versions: [manualVersion], defaultEdition: null });
 await assert.rejects(unready.start({ savedVersionId: manualVersion.id }), error => error.code === "saved_version_not_ready");
 const changed = fixture([{ ...ready, files: [{ ...ready.files[0], size: 1 }] }], true, [], undefined, undefined, { versions: [manualVersion], defaultEdition: null });
 await assert.rejects(changed.start({ savedVersionId: manualVersion.id }), error => error.code === "saved_version_file_changed");
 const providerError = new Error("Provider temporarily unavailable");
 const unavailable = fixture([], true, [], undefined, undefined, { versions: [manualVersion], defaultEdition: null, providerError });
 await assert.rejects(unavailable.start({ savedVersionId: manualVersion.id }), error => error === providerError);
});

test("Watch records only torrents it adds itself, for the weekly TorBox cleanup", async () => {
 const fresh = fixture([]);
 assert.equal((await fresh.start()).jobId, "99");
 assert.deepEqual(fresh.added, [{ jobId: "99", hash, purpose: "playback" }]);
 const preparing = { ...ready, ready: false, progress: 0.2, files: [] };
 const existing = fixture([preparing]);
 await existing.start();
 assert.deepEqual(existing.added, [], "a release already in the account is never recorded as Novi's");
});

test("an empty search with busy sources tells the viewer to wait instead of reporting no copy", async () => {
  const soon = Date.now() + 90_000;
  const busy = fixture([], true, [], undefined, undefined, undefined, { results: {}, providers: [
    { id: "torrentio", name: "Torrentio", status: "failed", resultCount: 0, retryAt: soon, reason: "Provider is cooling down after a rate limit." },
    { id: "isohunt2", name: "Isohunt2", status: "ok", resultCount: 0 },
  ] });
  await assert.rejects(busy.start(), error => error.code === "search_sources_busy" && error.status === 503
    && error.retryAfter >= 89 && error.retryAfter <= 91 && /1 of 2 didn't answer/.test(error.message) && /Try again in about a minute\./.test(error.message));
  const answered = fixture([], true, [], undefined, undefined, undefined, { results: {}, providers: [{ id: "isohunt2", name: "Isohunt2", status: "ok", resultCount: 0 }] });
  await assert.rejects(answered.start(), error => error.code === "no_acquisition_candidate" && error.status === 404 && /searched all of its sources/.test(error.message));
});

const busySources = { results: {}, providers: [{ id: "torrentio", name: "Torrentio", status: "failed", resultCount: 0, reason: "Provider is cooling down after a rate limit." }] };

test("busy sources hand the title to the background search, and the message says so", async () => {
  const f = fixture([], true, [], undefined, undefined, undefined, { ...busySources, background: "started" });
  await assert.rejects(f.start(), error => error.code === "search_sources_busy" && error.retryAfter === 30 && /Try again in about 30 seconds\. Novi will also keep searching in the background/.test(error.message));
  assert.deepEqual(JSON.parse(JSON.stringify(f.background)), [{ account: "scope", mediaType: "movie", tvdbId: 1, season: 0, episode: 0, profile: { preset: "balanced" }, source: "playback" }]);
  const unavailable = fixture([], true, [], undefined, undefined, undefined, busySources);
  await assert.rejects(unavailable.start(), error => !/background/.test(error.message));
  for (const special of [{ download: true }, { preferSdr: true }, { excludedSources: ["/watch/1/0"] }, { edition: "extended" }]) {
    const skipped = fixture([], true, [], undefined, undefined, undefined, { ...busySources, background: "started" });
    await assert.rejects(skipped.start(special), error => !/background/.test(error.message));
    assert.equal(skipped.background.length, 0, JSON.stringify(special));
  }
  const missing = fixture([], true, [], undefined, undefined, undefined, { results: {}, providers: [{ id: "isohunt2", name: "Isohunt2", status: "ok", resultCount: 0 }], background: "started" });
  await assert.rejects(missing.start(), error => error.code === "no_acquisition_candidate");
  assert.equal(missing.background.length, 0, "a real miss is not retried");
});

test("a saved link passed over for quality still plays when the live search finds nothing", async () => {
  const saved = { hash, magnet: `magnet:?xt=urn:btih:${hash}`, title: ready.name, size: 1e8, scope: 0 };
  for (const preset of ["balanced", "cinema"]) {
    const f = fixture([], true, [], undefined, undefined, undefined, { ...busySources, saved: { [preset]: saved }, acceptSaved: () => false, background: "started" });
    assert.equal((await f.start()).jobId, "99", preset);
    assert.equal(f.background.length, 0);
  }
  const rejected = fixture([], true, [hash], undefined, undefined, undefined, { ...busySources, saved: { balanced: saved }, acceptSaved: () => false });
  await assert.rejects(rejected.start(), error => error.code === "search_sources_busy", "a rejected copy never comes back");
});

test("the background search verifies cached files and adds nothing to TorBox", async () => {
  const good = magnet("Example.2020.1080p.WEB-DL.x264", "c"), wrong = magnet("Example.2020.1080p.BluRay.x264", "b");
  const file = name => [{ ...ready.files[0], name }];
  const discovery = { results: { exact: [wrong, good] }, acceptSaved: () => true,
    files: new Map([["b".repeat(40), file("Another.Film.2019.1080p.mp4")], ["c".repeat(40), file("Example.2020.1080p.WEB-DL.x264.mp4")]]) };
  const f = fixture([], true, [], undefined, undefined, undefined, discovery);
  const found = await f.exports.searchCachedLink(input, true);
  assert.equal(found.state, "found"); assert.equal(found.release.hash, "c".repeat(40)); assert.ok(found.score >= 60);
  assert.equal(f.counts.creates, 0); assert.equal(f.counts.account, 0);
  const rejecting = fixture([], true, ["c".repeat(40)], undefined, undefined, undefined, discovery);
  assert.equal((await rejecting.exports.searchCachedLink(input, true)).state, "none");
  const small = fixture([], true, [], undefined, undefined, undefined, { ...discovery, acceptSaved: () => false });
  assert.equal((await small.exports.searchCachedLink(input, true)).state, "none");
});

test("a background search saves a fallback only without a better copy, and never one over the limit", async () => {
  const release = (label, digit, size) => [{ ...magnet(`Example.2020.${label}.x264`, digit), size: size * 1e9 }, [digit.repeat(40), [{ ...ready.files[0], name: `Example.2020.${label}.x264.mp4`, size: size * 1e9 }]]];
  const search = async entries => {
    const f = fixture([], true, [], undefined, undefined, undefined, { realRules: true, results: { exact: entries.map(([result]) => result) }, files: new Map(entries.map(([, files]) => files)) });
    return (await f.exports.searchCachedLink({ ...input, runtimeMinutes: 120, streamingProfile: streamingProfile.DEFAULT_STREAMING_PROFILE }, true)).release?.title;
  };
  const low = release("720p", "b", 2), large = release("1080p", "c", 5.5), huge = release("2160p", "d", 20);
  assert.equal(await search([huge, low, large]), "Example.2020.1080p.x264");
  assert.equal(await search([huge, low]), "Example.2020.720p.x264");
  assert.equal(await search([huge]), undefined);
});

test("one dead source keeps a waiting viewer's search going but not a nightly one", async () => {
  const ok = id => ({ id, name: id, status: "ok", resultCount: 0 }), failed = id => ({ id, name: id, status: "failed", resultCount: 0, reason: "Provider request failed (HTTP 403)." });
  const search = (providers, anyBusy) => fixture([], true, [], undefined, undefined, undefined, { results: {}, providers }).exports.searchCachedLink(input, anyBusy);
  assert.equal((await search([ok("a"), ok("b"), failed("c")], true)).state, "busy");
  assert.equal((await search([ok("a"), ok("b"), failed("c")], false)).state, "none");
  assert.equal((await search([ok("a"), failed("b"), failed("c")], false)).state, "busy");
  // AudiobookBay and 1337x (answered through Torrentio) were never really asked.
  const included = { ...ok("1337x"), reason: "Included in Torrentio results." };
  assert.equal((await search([ok("audiobookbay"), included, ok("a"), failed("torrentio")], false)).state, "busy");
});
