import assert from "node:assert/strict";
import test from "node:test";
import { consolidatePacks, packEpisodeCoverage, picksFor } from "../modules/acquisition/pack-consolidation.ts";
import { DEFAULT_STREAMING_PROFILE } from "../modules/profiles/streaming-profile.ts";

const GB = 1_000_000_000;
const ACCOUNT = "a".repeat(64);
const hash = (letter) => letter.repeat(40);
const episodes = (season, count) => Array.from({ length: count }, (_, index) => ({ season, episode: index + 1, runtimeMinutes: 60 }));
const label = (season, episode) => `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
const packFiles = (list, quality = "1080p", folder = (season) => `Show/Season ${season}/`) =>
  list.map(({ season, episode }) => ({ name: `${folder(season)}Show.${label(season, episode)}.${quality}.WEB-DL.mkv`, size: GB }));
const release = (letter, title) => ({ hash: hash(letter), magnet: `magnet:?xt=urn:btih:${hash(letter)}`, title, size: 10 * GB });
const single = (id, season, episode, quality = "1080p") => ({ id, name: `Show.${label(season, episode)}.${quality}.WEB-DL`, hash: String(id).padStart(40, "0"), ready: true, size: GB,
  files: [{ id: 0, name: `Show.${label(season, episode)}.${quality}.WEB-DL.mkv`, size: GB, mediaType: "video/x-matroska", streamable: true }] });

function fixture({ ended = false, aired = episodes(1, 4), picks = [], downloads = [], results = {}, cached = new Map(), account = ACCOUNT, readyAfter = 1 } = {}) {
  const calls = { searches: [], cacheChecks: 0, adds: [], adopted: null, sleeps: 0, downloadChecks: 0 };
  let nextId = 500;
  const added = new Map();
  const deps = {
    show: async () => ({ title: "Show", year: "2020", imdbId: null, isAnime: false, ended, aired }),
    account: async () => account,
    picks: async () => picks,
    downloads: async () => downloads,
    search: async (_show, _season, query, kind) => { calls.searches.push([query, kind]); return results[query] ?? []; },
    cachedFiles: async (hashes) => { calls.cacheChecks++; return new Map(hashes.flatMap(value => cached.has(value) ? [[value, cached.get(value)]] : [])); },
    add: async (item) => { calls.adds.push(item.hash); const id = nextId++; added.set(id, item); return id; },
    download: async (id) => {
      calls.downloadChecks++;
      const existing = downloads.find(entry => entry.id === id);
      if (existing) return existing;
      const item = added.get(id);
      if (!item || calls.downloadChecks < readyAfter) return { id, name: item?.title ?? "", hash: item?.hash ?? null, ready: false, size: null, files: [] };
      return { id, name: item.title, hash: item.hash, ready: true, size: item.size,
        files: cached.get(item.hash).map((file, index) => ({ id: index + 10, ...file, mediaType: "video/x-matroska", streamable: true })) };
    },
    adopt: async (adoption) => { calls.adopted = adoption; },
  };
  const steps = { run: (_name, action) => action(), sleep: async () => { calls.sleeps++; } };
  return { calls, run: (season = 1, options = {}) => consolidatePacks({ account: ACCOUNT, tvdbId: 7, season, profile: DEFAULT_STREAMING_PROFILE, ...options }, deps, steps) };
}

test("an airing show adopts a partial season pack and retires only the singles it covers", async () => {
  const pack = release("b", "Show.S01.1080p.WEB-DL");
  const f = fixture({
    aired: episodes(1, 5),
    downloads: [single(1, 1, 2), single(2, 1, 5)],
    results: { "Show S01": [pack] },
    cached: new Map([[pack.hash, packFiles(episodes(1, 4))]]),
  });
  const outcome = await f.run();
  assert.deepEqual(outcome, { state: "adopted", tier: "partial", hash: pack.hash, episodes: 4, superseded: 1 });
  assert.deepEqual(f.calls.searches, [["Show S01", "season"], ["Show", "series"]]);
  assert.deepEqual(f.calls.adopted.picks, [{ scope: 10000, coverage: [10001, 10002, 10003, 10004] }]);
  assert.deepEqual(f.calls.adopted.superseded, [1], "the episode 5 single stays");
  assert.deepEqual(f.calls.adopted.references.map(ref => [ref.episode, ref.fileId]), [[1, 10], [2, 11], [3, 12], [4, 13]]);
});

test("an ended show prefers a complete-series pack and stops searching once one is found", async () => {
  const series = release("c", "Show.Complete.Series.1080p.WEB-DL");
  const aired = [...episodes(1, 3), ...episodes(2, 3)];
  const f = fixture({ ended: true, aired, results: { "Show complete": [series] }, cached: new Map([[series.hash, packFiles(aired)]]) });
  const outcome = await f.run(2);
  assert.equal(outcome.state, "adopted");
  assert.equal(outcome.tier, "series");
  assert.deepEqual(f.calls.searches, [["Show complete", "series"]]);
  assert.deepEqual(f.calls.adopted.picks, [{ scope: 0, coverage: [10001, 10002, 10003, 20001, 20002, 20003] }]);
});

test("a complete season beats a partial pack, and a multi-season pack gets one pick per season", async () => {
  const aired = [...episodes(1, 4), ...episodes(2, 4), ...episodes(3, 4)];
  const partial = release("d", "Show.S02.1080p");
  const multi = release("e", "Show.S01-S02.1080p");
  const f = fixture({
    ended: true, aired,
    results: { "Show": [multi], "Show S02": [partial] },
    cached: new Map([[partial.hash, packFiles(episodes(2, 3))], [multi.hash, packFiles([...episodes(1, 4), ...episodes(2, 4)])]]),
  });
  const outcome = await f.run(2);
  assert.equal(outcome.tier, "seasons");
  assert.equal(outcome.hash, multi.hash);
  assert.deepEqual(f.calls.adopted.picks.map(pick => pick.scope), [10000, 20000]);
});

test("a 720p pack is never adopted, and a pack never replaces a higher-resolution single", async () => {
  const low = release("f", "Show.S01.720p.WEB-DL");
  const f = fixture({ results: { "Show S01": [low] }, cached: new Map([[low.hash, packFiles(episodes(1, 4), "720p")]]) });
  assert.deepEqual(await f.run(), { state: "skipped", reason: "no-pack" });
  assert.equal(f.calls.adds.length, 0);
  const pack = release("g", "Show.S01.1080p.WEB-DL");
  const g = fixture({ downloads: [single(3, 1, 2, "2160p")], results: { "Show S01": [pack] }, cached: new Map([[pack.hash, packFiles(episodes(1, 4))]]) });
  assert.deepEqual(await g.run(), { state: "skipped", reason: "no-pack" });
  assert.equal(g.calls.adds.length, 0);
});

test("existing complete coverage skips the search; a partial pick is replaced only by more coverage", async () => {
  const covered = fixture({ picks: [{ scope: 10000, coverage: [10001, 10002, 10003, 10004] }] });
  assert.deepEqual(await covered.run(), { state: "skipped", reason: "already-covered" });
  assert.equal(covered.calls.searches.length, 0);
  const same = release("h", "Show.S01.1080p");
  const partialPick = { scope: 10000, coverage: [10001, 10002, 10003] };
  const noGain = fixture({ picks: [partialPick], results: { "Show S01": [same] }, cached: new Map([[same.hash, packFiles(episodes(1, 3))]]) });
  assert.deepEqual(await noGain.run(), { state: "skipped", reason: "no-pack" });
  const full = fixture({ picks: [partialPick], results: { "Show S01": [same] }, cached: new Map([[same.hash, packFiles(episodes(1, 4))]]) });
  assert.equal((await full.run()).tier, "season");
});

test("an ended show with a complete season pick only looks for a whole-series pack", async () => {
  const f = fixture({ ended: true, aired: [...episodes(1, 2), ...episodes(2, 2)], picks: [{ scope: 10000, coverage: [10001, 10002] }] });
  assert.deepEqual(await f.run(), { state: "skipped", reason: "no-pack" });
  assert.deepEqual(f.calls.searches, [["Show complete", "series"], ["Show", "series"]]);
});

test("a pack already in the account is adopted without searching or adding", async () => {
  const files = packFiles(episodes(1, 4)).map((file, index) => ({ id: index, ...file, mediaType: "video/x-matroska", streamable: true }));
  const owned = { id: 42, name: "Show.S01.1080p.WEB-DL", hash: hash("i"), ready: true, size: 4 * GB, files };
  const f = fixture({ downloads: [owned, single(1, 1, 1)] });
  const outcome = await f.run();
  assert.equal(outcome.state, "adopted");
  assert.equal(f.calls.adds.length, 0);
  assert.deepEqual(f.calls.adopted.superseded, [1]);
  assert.equal(f.calls.adopted.torrentId, 42);
});

test("another show's singles and pack files are never touched", async () => {
  const pack = release("j", "Show.S01.1080p.WEB-DL");
  const other = { ...single(9, 1, 2), name: "Other.Show.S01E02.1080p", files: [{ id: 0, name: "Other.Show.S01E02.1080p.mkv", size: GB, mediaType: "video/x-matroska", streamable: true }] };
  const bare = { ...single(8, 1, 3), name: "Unrelated.Download", files: [{ id: 0, name: "S01E03.mkv", size: GB, mediaType: "video/x-matroska", streamable: true }] };
  const f = fixture({ downloads: [other, bare, single(1, 1, 1)], results: { "Show S01": [pack] }, cached: new Map([[pack.hash, packFiles(episodes(1, 4))]]) });
  await f.run();
  assert.deepEqual(f.calls.adopted.superseded, [1]);
});

test("torrents are retired only when the pack covers every episode they hold", async () => {
  const pack = release("m", "Show.S01.1080p.WEB-DL");
  const multi = (id, name, numbers) => ({ ...single(id, 1, numbers[0]), name, files: numbers.map((episode, index) => ({ id: index, name: `Show.S01E0${episode}.1080p.mkv`, size: GB, mediaType: "video/x-matroska", streamable: true })) });
  const f = fixture({
    aired: episodes(1, 4),
    downloads: [
      single(2, 1, 2), single(3, 1, 3, "720p"), single(4, 1, 4), single(5, 2, 1),
      multi(7, "Show.S01E01-E02.1080p", [1, 2]),
      multi(9, "Show.S01.Partial.1080p", [3, 4]),
      { ...single(8, 1, 1), hash: pack.hash },
    ],
    results: { "Show S01": [pack] },
    cached: new Map([[pack.hash, packFiles(episodes(1, 3))]]),
  });
  await f.run();
  assert.deepEqual(f.calls.adopted.superseded, [2, 3, 7],
    "a smaller pack it covers goes too; not uncovered episodes, other seasons, a pack with an uncovered episode, or the pack itself");
});

test("a changed TorBox account, too few aired episodes, or a pack that never readies stops safely", async () => {
  assert.deepEqual(await fixture({ account: "b".repeat(64) }).run(), { state: "skipped", reason: "account-changed" });
  assert.deepEqual(await fixture({ aired: episodes(1, 1) }).run(), { state: "skipped", reason: "too-few-episodes" });
  const pack = release("k", "Show.S01.1080p");
  const slow = fixture({ results: { "Show S01": [pack] }, cached: new Map([[pack.hash, packFiles(episodes(1, 4))]]), readyAfter: 99 });
  assert.deepEqual(await slow.run(), { state: "skipped", reason: "not-ready" });
  assert.equal(slow.calls.adopted, null);
  assert.equal(slow.calls.sleeps, 4);
});

test("season picks need two covered episodes each; a series pick is one show-wide row", () => {
  const entry = (season, episode) => ({ season, episode, file: { id: episode, name: "", size: GB }, fit: 1 });
  assert.deepEqual(picksFor("seasons", [entry(1, 1), entry(1, 2), entry(2, 1)]), [{ scope: 10000, coverage: [10001, 10002] }]);
  assert.deepEqual(picksFor("series", [entry(2, 1), entry(1, 1)]), [{ scope: 0, coverage: [10001, 20001] }]);
});

test("the pack finder is requested at most once per account, show and season per day, and never blocks playback", async () => {
  const { packWorkflowId, requestPackConsolidation } = await import("../modules/acquisition/pack-workflow-binding.ts");
  const params = { account: ACCOUNT, tvdbId: 7, season: 2, profile: DEFAULT_STREAMING_PROFILE };
  const day = new Date("2026-12-21T05:00:00Z");
  assert.equal(packWorkflowId(params, day), `pack-${"a".repeat(16)}-7-s2-20261221`);
  assert.match(packWorkflowId(params, day), /^[A-Za-z0-9_-]{1,100}$/);
  const created = new Set();
  const workflow = { create: async ({ id }) => { if (created.has(id)) throw new Error("instance already exists"); created.add(id); } };
  assert.equal(await requestPackConsolidation(params, workflow), "started");
  assert.equal(await requestPackConsolidation(params, workflow), "already-requested");
  assert.equal(await requestPackConsolidation(params, undefined), "unavailable");
});

test("each attempt is recorded at the start and with its outcome, for the nightly catch-up", async () => {
  const events = [];
  const steps = { run: (_name, action) => action(), sleep: async () => {} };
  const params = { account: ACCOUNT, tvdbId: 7, season: 1, profile: DEFAULT_STREAMING_PROFILE };
  const deps = {
    show: async () => ({ title: "Show", year: null, imdbId: null, isAnime: false, ended: true, aired: episodes(1, 4) }),
    account: async () => ACCOUNT, downloads: async () => [], search: async () => [], cachedFiles: async () => new Map(),
    // An ended show with a complete season pick only looks for a whole-series pack.
    picks: async () => [{ scope: 10000, coverage: [10001, 10002, 10003, 10004] }],
    recordStart: async (job) => { events.push(["start", job.tvdbId, job.season]); },
    recordFinish: async (_job, outcome, ended) => { events.push(["finish", outcome.state === "adopted" ? outcome.tier : outcome.reason, ended]); },
  };
  await consolidatePacks(params, deps, steps);
  assert.deepEqual(events, [["start", 7, 1], ["finish", "no-pack", true]]);
  events.length = 0;
  await consolidatePacks(params, { ...deps, account: async () => "b".repeat(64) }, steps);
  assert.deepEqual(events, [["start", 7, 1], ["finish", "account-changed", true]]);
});

test("pack and promotion publishes send whole-byte sizes the bigint column accepts", async () => {
  const { wholeBytes } = await import("../modules/acquisition/curated-torrents.ts");
  // An indexer size from a real preview run that failed the publish RPC.
  assert.equal(wholeBytes(104129966889.28), 104129966889);
  assert.equal(wholeBytes(8106750771.5), 8106750772);
  for (const size of [null, undefined, 0, 0.4, -5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(wholeBytes(size), null);
});

test("a link-only run saves the cached pack without adding it to TorBox", async () => {
  const pack = release("b", "Show.S01.1080p.WEB-DL");
  const f = fixture({ results: { "Show S01": [pack] }, cached: new Map([[pack.hash, packFiles(episodes(1, 4))]]) });
  assert.deepEqual(await f.run(1, { linkOnly: true }), { state: "adopted", tier: "season", hash: pack.hash, episodes: 4, superseded: 0 });
  assert.deepEqual(f.calls.adds, []); assert.equal(f.calls.downloadChecks, 0);
  assert.deepEqual(f.calls.adopted.picks, [{ scope: 10000, coverage: [10001, 10002, 10003, 10004] }]);
  assert.deepEqual([f.calls.adopted.torrentId, f.calls.adopted.references, f.calls.adopted.superseded], [null, [], []]);
});

test("a pack named with the show's other English name is recognised, another show's is not", () => {
  const aired = [1, 2].map(episode => ({ season: 1, episode, runtimeMinutes: 60 }));
  const files = name => aired.map(({ episode }) => ({ id: episode, name: `${name}.S01E0${episode}.1080p.mkv`, size: 1_000_000_000 }));
  const covered = (name, titleAliases) => packEpisodeCoverage({ title: "Lioness", titleAliases, isAnime: false }, `${name} S01 1080p`, files(name), aired, DEFAULT_STREAMING_PROFILE).length;
  assert.deepEqual([covered("Special.Ops.Lioness", ["Special Ops: Lioness"]), covered("Special.Ops.Lioness", []), covered("Black.Ops.Lioness", ["Special Ops: Lioness"]), covered("Lioness", [])], [2, 0, 0, 2]);
});
