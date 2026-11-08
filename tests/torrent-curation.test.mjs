import assert from "node:assert/strict";
import { test } from "node:test";
import { scanTitle, targetQueue } from "../scripts/torrent-curation-scan.mjs";

const hash = digit => digit.repeat(40);
const release = (title, digit, seeders = 12) => ({
  title, sourceUrl: "magnet:?xt=urn:btih:" + hash(digit),
  protocol: "native", categories: [], seeders, size: 1_000_000_000,
});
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
    cachedMetadata: async hashes => new Map(hashes.filter(id => metadata[id]).map(id => [id, metadata[id]])),
  };
}

test("playlist entries keep their position and identity across popularity deduplication", () => {
  assert.deepEqual(targetQueue([
    { mediaId: "2", mediaType: "movie" }, { mediaId: "bad", mediaType: "movie" },
    { tvdbId: 2, mediaType: "series" }, { tvdbId: 2, mediaType: "movie" },
  ]), [{ tvdbId: 2, mediaType: "movie" }, { tvdbId: 2, mediaType: "series" }]);
});

test("verified show pack covers aired episodes and skips individual searches", async () => {
  const dependencies = fixture({ "Example Show Complete": [release("Example.Show.Complete.1080p", "a")] }, {
    [hash("a")]: ["Example.Show.S01E01.mkv", "Example.Show.S01E02.mkv", "Example.Show.S02E01.mkv"],
  });
  const result = await scanTitle(series, dependencies);
  assert.deepEqual(result.selections.map(({ scope, episodes }) => [scope, episodes]), [["show", [11, 12, 21]]]);
  assert.deepEqual(dependencies.searched, ["Example Show Complete"]);
});

test("an incomplete show pack falls back to a verified season and seeded episode", async () => {
  const dependencies = fixture({
    "Example Show Complete": [release("Example.Show.Complete.1080p", "a")],
    "Example Show S02E01": [release("Example.Show.S02E01.1080p", "b"), release("Example.Show.S02E01.2160p", "c", 0)],
  }, { [hash("a")]: ["Example.Show.S01E01.mkv", "Example.Show.S01E02.mkv", "Sample/S02E01.mkv"] });
  const result = await scanTitle(series, dependencies);
  assert.deepEqual(result.selections.map(({ scope, hash }) => [scope, hash]), [["season:1", hash("a")], ["episode:21", hash("b")]]);
  assert.equal(result.missing, 0);
});

test("a collection magnet lists only verified movie members", async () => {
  const movie = { name: "Example Film", tvdbId: 1, year: "2020", mediaType: "movie", runtime: 100 };
  const dependencies = fixture({ "Example Collection": [release("Example.Collection.1080p", "d")] }, {
    [hash("d")]: ["Example.Film.2020.1080p.mkv", "Second.Film.2022.1080p.mkv"],
  });
  dependencies.findCollections = async () => [{ name: "Example Collection", members: [
    movie, { ...movie, name: "Second Film", tvdbId: 2, year: "2022" }, { ...movie, name: "Third Film", tvdbId: 3 },
  ] }];
  const result = await scanTitle(movie, dependencies);
  assert.deepEqual(result.selections[0]?.collectionMembers, [1, 2]);
  const complete = await scanTitle(movie, { ...dependencies, requireFullCollection: true });
  assert.deepEqual(complete.selections, [], "dashboard refresh requires a pack covering every member");
});

test("a targeted episode refresh does not search the show or season", async () => {
  const dependencies = fixture({ "Example Show S02E01": [release("Example.Show.S02E01.1080p", "b")] }, {});
  const title = { ...series, seasons: [series.seasons[1]] };
  const result = await scanTitle(title, { ...dependencies, onlyScope: 20001 });
  assert.deepEqual(dependencies.searched, ["Example Show S02E01"]);
  assert.deepEqual(result.selections[0].coverage, [20001]);
});
