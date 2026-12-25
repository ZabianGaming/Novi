import assert from "node:assert/strict";
import { test } from "node:test";
import { scanProgress, scanTitle, targetQueue } from "../Curator/torrent-curation-scan.mjs";
import { existingCoverage, fillGaps } from "../Curator/torrent-curation-coverage.mjs";

const hash = digit => digit.repeat(40);
const release = (title, digit, seeders = 12) => ({
  title, sourceUrl: "magnet:?xt=urn:btih:" + hash(digit),
  protocol: "native", categories: [], seeders, size: 1_000_000_000,
});
const file = (name, size = null) => ({ name, size });
const episode = (tvdbId, seasonNumber, episodeNumber, aired = "2026-01-01") =>
  ({ tvdbId, seasonNumber, episodeNumber, aired, runtimeMinutes: 30 });
const series = {
  name: "Example Show", mediaType: "series", tvdbId: 1, year: "2020", seasons: [
    { seasonNumber: 1, episodes: [episode(11, 1, 1), episode(12, 1, 2)] },
    { seasonNumber: 2, episodes: [episode(21, 2, 1), episode(22, 2, 2, "2027-01-01")] },
  ],
};
const asOf = "2026-11-07";

function fixture(queries, metadata) {
  const searched = [];
  return {
    searched, asOf, preset: "balanced",
    search: async query => {
      searched.push(query);
      return { results: queries[query] ?? [], providers: [{ status: "ok" }] };
    },
    cachedFiles: async hashes => new Map(hashes.filter(id => metadata[id]).map(id => [id, metadata[id]])),
  };
}

test("playlist entries keep their position and identity across popularity deduplication", () => {
  assert.deepEqual(targetQueue([
    { mediaId: "2", mediaType: "movie" }, { mediaId: "bad", mediaType: "movie" },
    { tvdbId: 2, mediaType: "series" }, { tvdbId: 2, mediaType: "movie" },
  ]), [{ tvdbId: 2, mediaType: "movie" }, { tvdbId: 2, mediaType: "series" }]);
});

test("verified show pack covers aired episodes and skips individual searches", async () => {
  const dependencies = fixture({ "Example Show complete": [release("Example.Show.Complete.1080p", "a")] }, {
    [hash("a")]: ["Example.Show.S01E01.mkv", "Example.Show.S01E02.mkv", "Example.Show.S02E01.mkv"].map(name => file(name, 500_000_000)),
  });
  const result = await scanTitle({ ...series, status: "Ended" }, dependencies);
  assert.deepEqual(result.selections.map(({ scope, episodes, tier }) => [scope, episodes, tier]), [["show", [11, 12, 21], "series"]]);
  assert.deepEqual(dependencies.searched, ["Example Show complete"]);
  assert.equal(result.ended, true);
});

test("pack files must meet the 1080p standard and the per-episode size", async () => {
  const files = ["Example.Show.S01E01.mkv", "Example.Show.S01E02.mkv"];
  const dependencies = fixture({ "Example Show": [release("Example.Show.S01.720p", "a"), release("Example.Show.S01.1080p", "b")] }, {
    [hash("a")]: files.map(name => file(name, 500_000_000)),
    [hash("b")]: files.map(name => file(name, 40_000_000_000)),
  });
  const result = await scanTitle({ ...series, seasons: [series.seasons[0]] }, dependencies);
  assert.deepEqual(result.selections, []);
  assert.equal(result.missing, 2);
});

test("an incomplete show pack falls back to a verified season and seeded episode", async () => {
  const dependencies = fixture({
    "Example Show": [release("Example.Show.Complete.1080p", "a")],
    "Example Show S02E01": [release("Example.Show.S02E01.1080p", "b"), release("Example.Show.S02E01.2160p", "c", 0)],
  }, { [hash("a")]: ["Example.Show.S01E01.mkv", "Example.Show.S01E02.mkv", "Sample/S02E01.mkv"].map(name => file(name, 500_000_000)) });
  const result = await scanTitle(series, dependencies);
  assert.deepEqual(result.selections.map(({ scope, hash }) => [scope, hash]), [["season:1", hash("a")], ["episode:21", hash("b")]]);
  assert.equal(result.missing, 0);
});

test("a collection magnet lists only verified movie members", async () => {
  const movie = { name: "Example Film", tvdbId: 1, year: "2020", mediaType: "movie", runtime: 100 };
  const dependencies = fixture({ "Example Collection": [release("Example.Collection.1080p", "d")] }, {
    [hash("d")]: [file("Example.Film.2020.1080p.mkv", 1_667_000_000), file("Second.Film.2022.1080p.mkv", 1_667_000_000)],
  });
  dependencies.findCollections = async () => [{ name: "Example Collection", members: [
    movie, { ...movie, name: "Second Film", tvdbId: 2, year: "2022" }, { ...movie, name: "Third Film", tvdbId: 3 },
  ] }];
  const result = await scanTitle(movie, dependencies);
  assert.deepEqual(result.selections[0]?.collectionMembers, [1, 2]);
  assert.equal(result.selections[0].size, 3_334_000_000, "the published pack total uses provider file sizes");
  const complete = await scanTitle(movie, { ...dependencies, requireFullCollection: true });
  assert.deepEqual(complete.selections, [], "dashboard refresh requires a pack covering every member");
});

test("an underestimated movie pack cannot win with a 48 GB movie on Standard", async () => {
  const movie = { name: "Example Film", tvdbId: 1, year: "2020", mediaType: "movie", runtime: 124 };
  const second = { ...movie, name: "Second Film", tvdbId: 2, year: "2022", runtime: 120 };
  const dependencies = fixture({
    "Example Collection": [{ ...release("Example.Collection.2160p", "d"), size: 4_000_000_000 }],
    "Example Film 2020": [release("Example.Film.2020.1080p", "e")],
  }, {
    [hash("d")]: [file("Example.Film.2020.2160p.mkv", 48_513_657_895), file("Second.Film.2022.1080p.mkv", 2_000_000_000)],
  });
  dependencies.findCollections = async () => [{ name: "Example Collection", members: [movie, second] }];
  const result = await scanTitle(movie, dependencies);
  assert.equal(result.selections[0].hash, hash("e"));
  assert.equal(result.selections[0].collectionMembers, undefined);

  const smaller = fixture({ "Example Collection": [release("Example.Collection.1080p", "f")] }, {
    [hash("f")]: [file("Example.Film.2020.1080p.mp4", 2_131_109_949), file("Second.Film.2022.1080p.mp4", 2_000_000_000)],
  });
  const valid = await scanTitle(movie, { ...smaller, findCollections: dependencies.findCollections });
  assert.equal(valid.selections[0].hash, hash("f"));
  assert.deepEqual(valid.selections[0].collectionMembers, [1, 2]);
});

test("a targeted episode refresh does not search the show or season", async () => {
  const dependencies = fixture({ "Example Show S02E01": [release("Example.Show.S02E01.1080p", "b")] }, {});
  const title = { ...series, seasons: [series.seasons[1]] };
  const result = await scanTitle(title, { ...dependencies, onlyScope: 20001 });
  assert.deepEqual(dependencies.searched, ["Example Show S02E01"]);
  assert.deepEqual(result.selections[0].coverage, [20001]);
});

test("a cached automatic movie and a manual movie both bypass discovery", async () => {
  const movie = { name: "Example Film", tvdbId: 1, year: "2020", mediaType: "movie", runtime: 100 };
  const dependencies = fixture({}, {});
  const save = { manual: [], automatic: [{ hash: hash("a"), scope: 0, preset: "balanced", coverage: [] }] };
  const cached = new Map([[hash("a"), [file("Example.Film.2020.1080p.mkv", 1_667_000_000)]]]);
  const covered = existingCoverage(movie, asOf, "balanced", save, cached);
  assert.equal((await scanTitle(movie, { ...dependencies, savedCoverage: covered })).skipReason, "cached");
  assert.equal(existingCoverage(movie, asOf, "balanced", save, new Map()).covered.size, 0);
  const manual = existingCoverage(movie, asOf, "balanced", { ...save, manual: [{ season: 0, episode: 0 }] }, new Map());
  assert.equal((await scanTitle(movie, { ...dependencies, savedCoverage: manual })).skipReason, "manual");
  assert.deepEqual(dependencies.searched, []);
});

test("unreleased titles and missing aired episodes have separate skip reasons", async () => {
  const dependencies = fixture({}, {});
  const upcoming = { name: "Example Film", mediaType: "movie", releaseDate: "2027-01-01" };
  assert.equal((await scanTitle(upcoming, dependencies)).skipReason, "unreleased");
  assert.equal((await scanTitle({ ...series, seasons: [] }, dependencies)).skipReason, "no-aired-episodes");
  const onlyLaterEpisodes = { ...series, seasons: [series.seasons[1]] };
  assert.equal((await scanTitle(onlyLaterEpisodes, { ...dependencies, starterOnly: true })).skipReason, "starter-not-aired");
  assert.deepEqual(dependencies.searched, []);
});

test("a verified multi-season pack fills gaps without replacing the manual default", async () => {
  const dependencies = fixture({ "Example Show": [release("Example.Show.S01-S02.1080p", "a")] }, {
    [hash("a")]: ["Example.Show.S01E01.mkv", "Example.Show.S01E02.mkv", "Example.Show.S02E01.mkv"].map(name => file(name, 500_000_000)),
  });
  const saved = { preference: { default_source_hash: hash("b") }, manual: [1, 2].map(ep => ({ season: 1, episode: ep, hash: hash("b") })), automatic: [] };
  const savedCoverage = { ...existingCoverage(series, asOf, "balanced", saved, new Map()), saved };
  const result = await scanTitle(series, { ...dependencies, savedCoverage });
  assert.deepEqual(dependencies.searched, ["Example Show"]);
  assert.deepEqual(result.selections.map(pick => pick.coverage), [[20001]]);
  assert.equal(result.reviews[0].defaultHash, hash("b"));
  assert.deepEqual(result.reviews[0].coverage.map(file => [file.season, file.episode]), [[1, 1], [1, 2], [2, 1]]);
  assert.equal(result.missing, 0);
});

test("TV starter mode caches the correct S1E1 and skips searches for subsequent episodes", async () => {
  const dependencies = fixture({ "Example Show S01E01": [release("Example.Show.S01E01.1080p", "a"), release("Example.Show.S01E01.1080p.HEVC", "b")] }, {
    [hash("a")]: [file("Example.Show.S01E02.1080p.mkv", 500_000_000)],
    [hash("b")]: [file("Example.Show.S01E01.1080p.mkv", 500_000_000)],
  });
  const result = await scanTitle(series, { ...dependencies, starterOnly: true });
  assert.deepEqual(dependencies.searched, ["Example Show", "Example Show S01", "Example Show S01E01"]);
  assert.deepEqual(result.selections.map(pick => [pick.hash, pick.coverage]), [[hash("b"), [10001]]]);
});

test("publishing a wide pack uses a narrower scope when the scope already contains a valid pick", () => {
  const row = { media_type: "series", scope: 0, coverage: [10001, 20001, 20002], preset: "balanced" };
  const saved = { automatic: [{ scope: 0, coverage: [10001], preset: "balanced" }] };
  const proposals = fillGaps(row, saved, { covered: new Set([10001]), stale: [] });
  assert.deepEqual(proposals.map(pick => [pick.scope, pick.coverage]), [[20000, [20001, 20002]]]);
});

const single = (digit, key, title = "Example.Show.S01E0" + (key % 10) + ".1080p") =>
  ({ hash: hash(digit), scope: key, preset: "balanced", observed_at: "2026-11-01", coverage: [key], novi_curated_torrents: { title } });
const cachedSingles = rows => new Map(rows.map(row => [row.hash,
  [file(`Example.Show.S0${Math.floor(row.coverage[0] / 10000)}E0${row.coverage[0] % 10}.1080p.mkv`, 500_000_000)]]));

test("a season pack takes over cached single episodes without searching them again", async () => {
  const saved = { manual: [], automatic: [single("1", 10001), single("2", 10002), single("3", 20001, "Example.Show.S02E01.1080p")], preference: null };
  const savedCoverage = { ...existingCoverage(series, asOf, "balanced", saved, cachedSingles(saved.automatic)), saved };
  assert.deepEqual([...savedCoverage.settled], []);
  const dependencies = fixture({ "Example Show S01": [release("Example.Show.S01.1080p", "a")] }, {
    [hash("a")]: ["Example.Show.S01E01.1080p.mkv", "Example.Show.S01E02.1080p.mkv"].map(name => file(name, 500_000_000)),
  });
  const result = await scanTitle(series, { ...dependencies, savedCoverage });
  assert.deepEqual(dependencies.searched, ["Example Show", "Example Show S01"]);
  assert.deepEqual(result.selections.map(pick => [pick.scope, pick.coverage, pick.tier]), [["season:1", [10001, 10002], "season"]]);
  assert.equal(result.missing, 0);
});

test("a lower-resolution pack never replaces better singles, and complete packs are settled", async () => {
  const saved = { manual: [], automatic: [single("1", 10001), single("2", 10002)], preference: null };
  const title = { ...series, seasons: [series.seasons[0]] };
  const savedCoverage = { ...existingCoverage(title, asOf, "balanced", saved, cachedSingles(saved.automatic)), saved };
  const dependencies = fixture({ "Example Show S01": [release("Example.Show.S01.720p", "a")] }, {
    [hash("a")]: ["Example.Show.S01E01.720p.mkv", "Example.Show.S01E02.720p.mkv"].map(name => file(name, 500_000_000)),
  });
  const result = await scanTitle(title, { ...dependencies, savedCoverage });
  assert.deepEqual(result.selections, []);
  assert.equal(result.missing, 0);

  const pack = { hash: hash("p"), scope: 10000, preset: "balanced", observed_at: "2026-11-01", coverage: [10001, 10002], novi_curated_torrents: { title: "Example.Show.S01.1080p" } };
  const cached = new Map([[hash("p"), ["Example.Show.S01E01.1080p.mkv", "Example.Show.S01E02.1080p.mkv"].map(name => file(name, 500_000_000))]]);
  const settled = existingCoverage(title, asOf, "balanced", { manual: [], automatic: [pack] }, cached);
  assert.equal((await scanTitle(title, { ...dependencies, savedCoverage: settled })).skipReason, "cached");
});

test("publishing a season pack removes the single-episode picks it replaces", () => {
  const title = { ...series, seasons: [series.seasons[0]] };
  const saved = { manual: [], automatic: [single("1", 10001), single("2", 10002)] };
  const coverage = existingCoverage(title, asOf, "balanced", saved, cachedSingles(saved.automatic));
  const row = { media_type: "series", tvdb_id: 1, scope: 10000, coverage: [10001, 10002], preset: "balanced", hash: hash("a"), title: "Example.Show.S01.1080p" };
  const [proposal] = fillGaps(row, saved, coverage);
  assert.deepEqual(proposal.coverage, [10001, 10002]);
  assert.deepEqual(proposal.replaces, [hash("1"), hash("2")]);
  assert.deepEqual(proposal.stale.map(entry => [entry.scope, entry.coverage]), [[10001, [10001]], [10002, [10002]]]);
  assert.deepEqual(fillGaps({ ...row, title: "Example.Show.S01.720p" }, saved, coverage), [], "a 720p pack keeps the 1080p singles");
  assert.deepEqual(fillGaps({ ...row, scope: 10001, coverage: [10001] }, saved, coverage), [], "singles never replace singles");
});

test("scan progress counts searched titles against the chosen counts", () => {
  const progress = scanProgress({ statuses: { pending: 90 }, quotas: { movie: 30, series: 20 } });
  assert.equal(progress.label(), "1/50");
  progress.advance({ skipped: true });
  assert.equal(progress.label(), "1/50", "a covered title is replaced by the next one");
  progress.advance();
  assert.equal(progress.label(), "2/50");

  const resumed = scanProgress({ statuses: { done: 6, partial: 3, failed: 1, covered: 12, pending: 5 }, quotas: { movie: 50, series: 0 }, retries: 4 });
  assert.equal(resumed.label(), "7/50", "titles being retried are not counted as finished");
});

test("scan progress without counts uses the whole queue and any title limit", () => {
  const queue = scanProgress({ statuses: { done: 2, covered: 1, partial: 1, pending: 6 }, retries: 1 });
  assert.equal(queue.label(), "4/10");
  queue.advance({ skipped: true });
  assert.equal(queue.label(), "5/10");
  assert.equal(scanProgress({ statuses: { done: 2, pending: 8 }, maxTitles: 3 }).label(), "3/5");
});
