import * as searchAvailability from "../modules/acquisition/search-availability.ts";
import * as deploymentProfile from "../modules/deployment/profile.ts";
import * as deploymentCapabilities from "../modules/deployment/capabilities.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { supabaseFixture } from "./fixtures/supabase.mjs";
import { saveVersions, readVersions, versionItemKey } from "../modules/acquisition/version-store.ts";
import { findCachedRelease } from "../modules/acquisition/cache-priority.ts";
import { PreparationCache } from "../modules/acquisition/preparation-cache.ts";
import { magnetInfoHash, torrentInfoHash } from "../modules/acquisition/torrent-hash.ts";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { directFormatAllowed } from "../modules/acquisition/direct-format.ts";
import { playbackDeviceKey, saveVersionSuccess, successfulVersions } from "../modules/acquisition/version-success.ts";
import * as titleAliases from "../modules/acquisition/title-aliases.ts";

const scope = "a".repeat(64), item = "item_movie_tvdb_1";
const hash = index => index.toString(16).padStart(40, "0");
const candidate = index => ({ providerId: "fixture", providerName: "Fixture", protocol: "native", resultId: `unsafe-${index}`, title: `Example.2020.1080p.H264.AAC.${index}.mp4`, size: 1e9, categories: [2000], seeders: 100, peers: 0, grabs: 0, publishedAt: null, sourceUrl: `https://private.fixture/?apikey=secret-${index}` });
const versions = (...ids) => ids.map(index => ({ hash: hash(index), candidate: candidate(index) }));
/** Runs `work` with the app's server store pointed at a fresh Supabase fixture. */
async function withSupabase(work) {
  const supabase = await supabaseFixture();
  const original = Object.fromEntries(Object.keys(supabase.env).map(key => [key, process.env[key]]));
  Object.assign(process.env, supabase.env); const uninstall = supabase.install();
  try { return await work(supabase); }
  finally { uninstall(); await supabase.close(); for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
}

test("three cached choices preserve ranking and deduplicate aliases without adding torrents", async () => {
  const ranked = [1, 1, 2, 3, 4].map(index => ({ ...candidate(index), sourceUrl: `magnet:?xt=urn:btih:${hash(index)}` }));
  const found = await findCachedRelease(ranked, async row => ({ magnet: row.sourceUrl }), async hashes => new Set(hashes), new Set([hash(2)]), 3);
  assert.deepEqual(found.selections.map(row => row.hash), [hash(1), hash(3), hash(4)]);
  assert.equal(found.selected.candidate, ranked[0]);
});

test("shortlist and durable rejection are kept per account and title; metadata excludes acquisition URLs", () => withSupabase(async () => {
  await saveVersions(scope, item, versions(1, 2, 3));
  await saveVersions(scope, item, [], hash(1));
  await saveVersions(scope, item, versions(1, 3, 4));
  const rows = await readVersions(scope, item);
  assert.equal(rows.find(row => row.hash === hash(1)).rejected, true);
  assert.ok(rows.filter(row => !row.rejected).length <= 3);
  assert.doesNotMatch(JSON.stringify(rows), /apikey|secret|unsafe-|sourceUrl/);
  assert.deepEqual(await readVersions("b".repeat(64), item), []);
  assert.deepEqual(await readVersions(scope, "item_movie_tvdb_2"), []);
  assert.equal(versionItemKey({ tvdbId: 1, mediaType: "series", season: 2, episode: 3 }), "item_series_tvdb_1_s2_e3");
}));

test("Supabase schema is repeatable, service-only and keeps rejection tombstones while bounding active choices", async () => {
  const pg = freshPGlite();
  try {
    await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    const sql = await readFile(new URL("../supabase/migrations/202610190026_playback_versions.sql", import.meta.url), "utf8");
    await pg.exec(sql); await pg.exec(sql);
    const save = (values, reject = null, server = "server-one") => pg.query("select public.novi_save_playback_versions($1,$2,$3,$4::jsonb,$5)", [server, scope, item, JSON.stringify(values), reject]);
    await save(versions(1, 2, 3)); await save([], hash(1)); await save(versions(1, 4, 5));
    const { rows } = await pg.query("select * from public.novi_playback_versions where server_id='server-one'");
    assert.equal(rows.find(row => row.hash === hash(1)).rejected, true);
    assert.equal(rows.filter(row => !row.rejected).length, 2);
    await save(versions(1), null, "server-two");
    assert.equal((await pg.query("select rejected from public.novi_playback_versions where server_id='server-two'")).rows[0].rejected, false);
    await assert.rejects(save(versions(1, 2, 3, 4)), /Invalid versions/);
    await pg.exec("set role authenticated");
    await assert.rejects(pg.query("select * from public.novi_playback_versions"), /permission denied/);
    await assert.rejects(save([]), /permission denied/);
    await pg.exec("reset role; set role service_role;");
    assert.ok((await pg.query("select * from public.novi_playback_versions")).rows.length > 0);
  } finally { await pg.close(); }
});

test("acquisition saves three, verifies cached backups without adding them and switches without another indexer search", async () => {
  const supabase = await supabaseFixture();
  const original = Object.fromEntries(Object.keys(supabase.env).map(key => [key, process.env[key]]));
  Object.assign(process.env, supabase.env); const uninstall = supabase.install();
  let searches = 0, cacheChecks = 0, enabled = false, nearTarget = true;
  const downloads = new Map(), submissions = [];
  const dependencies = {
    "./version-success.ts": { playbackDeviceKey, successfulVersions },
    "./version-store": { readVersions, saveVersions, versionItemKey, versionAccountScope: async () => scope },
    "./preparation-cache": { PreparationCache }, "./cache-priority": { findCachedRelease },
    "./curated-torrents.ts": { lookupCuratedTorrent: async () => null },
    "./torbox-file-references.ts": { readTorBoxFileReference: async () => null, rememberTorBoxFile: async () => {} },
    "./added-torrents.ts": { recordAddedTorrent: async () => {} },
    "./search-availability.ts": searchAvailability, "./direct-format": { directFormatAllowed },
    "./torrent-hash.ts": { magnetInfoHash, torrentInfoHash },
    "./title-aliases.ts": titleAliases, "./prepared-search": { searchWatchReleases: async () => { searches++; return { results: [1,2,3,4].map(index => ({ ...candidate(index), sourceUrl: `magnet:?xt=urn:btih:${hash(index)}` })) }; } },
    "../profiles/streaming-profile": { normalizeStreamingProfile: value => value, streamingFit: () => 1, nearStreamingTarget: () => nearTarget, acceptableSavedFile: () => nearTarget, savedFileLevel: () => nearTarget ? "good" : null },
    "../profiles/search-profiles": { getPlaybackQuality: async () => ({}) },
    "../playback/settings.ts": { loadPlaybackSettings: async () => ({ preferConservativeFormats: enabled }) },
    "./release-selection": { isUnwantedFor: () => false, rankEligibleReleases: values => values },
    "./release-match": { hasPlausibleMediaIntent: () => true },
    "./playback-profile": { demotedForLanguage: () => false },
    "./release-language": { acceptsPlaybackLanguage: () => true },
    "../downloads/compatibility.ts": { downloadCompatibilityHint: () => 2 },
    "./release-identity": { evaluateReleaseIdentity: () => ({ accepted: true, identity: { year: "2020" } }) },
    "../profiles/dynamic-range.ts": { dynamicRangeFileHint: () => "sdr" },
    "../media-sources/cloud-store": { sourceRecord: async (id) => ({ item_id: id === "wrong" ? "item_movie_tvdb_2" : item, provider: "torbox", provider_key: `${Number(id.split("_")[2])}:0` }) },
    "../torbox/client": { TorBoxClientError: class extends Error {}, TorBoxClient: class {
      async supportsWebStreaming() { return false; }
      async listDownloads() { return [...downloads.values()]; }
      async cachedHashes(hashes) { cacheChecks++; return new Set(hashes); }
      async getDownload(id) { return downloads.get(id); }
      async cachedFiles(hashes) { return new Map(hashes.map(value => [value, [{ name: candidate(Number.parseInt(value, 16)).title, size: 1e9, mediaType: "video/mp4" }]])); }
      async createTorrent(magnet, cachedOnly) {
        assert.equal(cachedOnly, true, "preparation must never start an uncached download");
        const id = Number.parseInt(magnetInfoHash(magnet),16); submissions.push(id);
        downloads.set(id, { id, hash: hash(id), ready: true, name: candidate(id).title, files: [{ id:0, name:candidate(id).title, streamable:true, mediaType:"video/mp4", size:1e9 }] });
        return { jobId: String(id), state: "submitted", detail: "Ready" };
      }
    } },
  };
  const exports = {};
  const source = readFileSync(new URL("../modules/acquisition/service.ts", import.meta.url), "utf8") + "\nexport { submitBestTorrent, findDownload };";
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions:{ module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => name.includes("/deployment/profile") ? deploymentProfile : name.includes("/deployment/capabilities") ? deploymentCapabilities : name.endsWith("/deployment/server-store.ts") ? { serverStoreConfigured: () => false } : dependencies[name] ?? {}, process, crypto, TextEncoder, Date });
  const torbox = new dependencies["../torbox/client"].TorBoxClient();
  const input = { directOnly:true, tvdbId:1, mediaType:"movie", title:"Example", year:"2020", query:"Example 2020", scope:"title", streamingProfile:{preset:"balanced"}, deviceProfile:{directPlayProfiles:[{container:["mp4"],videoCodecs:["h264"]}]} };
  try {
    const first = await exports.submitBestTorrent(torbox, input, false);
    assert.equal(first.jobId, "1"); assert.equal(searches, 1);
    assert.equal((await readVersions(scope, item)).filter(row => !row.rejected).length, 3);
    const firstDownload = downloads.get(1);
    downloads.set(1, { ...firstDownload, ready: false });
    await exports.prepareWatchBackups(input);
    downloads.set(1, firstDownload);
    assert.deepEqual([...downloads.keys()], [1], "backups are verified from TorBox's cache, never added to the account");
    assert.ok((await readVersions(scope, item)).every(row => row.candidate.fileName?.endsWith(".mp4")));
    const deviceInput={...input,deviceId:"device-one"};
    await saveVersionSuccess(scope,item,await playbackDeviceKey(deviceInput.deviceId,input.deviceProfile),hash(3));
    const beforeCachedSelection = cacheChecks;
    assert.equal((await exports.submitBestTorrent(torbox, deviceInput,false)).jobId,"3","successful source becomes first saved candidate for this device");
    assert.equal(cacheChecks - beforeCachedSelection, 1, "saved availability checks are reused when ranking the same hashes");
    assert.equal((await exports.submitBestTorrent(torbox, {...deviceInput,deviceId:"another-device"},false)).jobId,"1","success does not transfer between devices");
    nearTarget=false;
    assert.equal((await exports.submitBestTorrent(torbox, deviceInput,false)).jobId,"1","current size/quality preference wins over prior success");
    nearTarget=true;
    const selection={...deviceInput,successfulVersionHashes:[hash(3)]};
    assert.equal(exports.findDownload([...downloads.values()],{title:"Example",year:"2020",mediaType:"movie"},selection).id,3,"existing ready copies use the same success preference");
    await exports.rejectWatchVersion(deviceInput,"source_torbox_3_0");
    assert.equal((await exports.submitBestTorrent(torbox, deviceInput,false)).jobId,"1","rejection overrides successful evidence");
    const beforeSwitch = searches;
    await exports.rejectWatchVersion(input, "source_torbox_1_0");
    const next = await exports.submitBestTorrent(torbox, input, false);
    assert.equal(next.jobId, "2"); assert.equal(searches, beforeSwitch);
    assert.equal((await readVersions(scope, item)).find(row => row.hash === hash(1)).rejected, true);
    await assert.rejects(exports.rejectWatchVersion(input, "wrong"), /does not belong/);
    enabled = true;
    await exports.submitBestTorrent(torbox, input, false);
    assert.ok(searches > beforeSwitch, "changed format preference must not blindly reuse the prior shortlist");
  } finally { uninstall(); await supabase.close(); for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
});
