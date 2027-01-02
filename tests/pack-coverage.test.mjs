import assert from "node:assert/strict";
import test from "node:test";
import { coverageTier, notLowerResolution, packCoverage, packFileFit, packScope, packSearchQueries, rankPacks, scopeMayInclude } from "../modules/acquisition/pack-coverage.ts";
import { holdsSeveralEpisodes } from "../modules/acquisition/episode-scope.ts";
import { DEFAULT_STREAMING_PROFILE } from "../modules/profiles/streaming-profile.ts";

const GB = 1_000_000_000;
const season = (number, count, runtimeMinutes = 60) => Array.from({ length: count }, (_, index) => ({ season: number, episode: index + 1, runtimeMinutes }));
const files = (number, count, size = GB, folder = "") => Array.from({ length: count }, (_, index) => ({
  id: number * 1000 + index + 1, name: `${folder}Show.S${String(number).padStart(2, "0")}E${String(index + 1).padStart(2, "0")}.1080p.WEB-DL.mkv`, size,
}));
const fit = (release) => (episode, file) => packFileFit(release, file, DEFAULT_STREAMING_PROFILE, { runtimeMinutes: episode.runtimeMinutes });

test("pack titles report their claimed scope, with season markers beating 'complete'", () => {
  assert.deepEqual(packScope("Show.S01E05.1080p.WEB-DL"), { kind: "episode" });
  assert.deepEqual(packScope("Show 2x05 720p"), { kind: "episode" });
  assert.deepEqual(packScope("Show.S02.1080p.WEB-DL"), { kind: "season", season: 2 });
  assert.deepEqual(packScope("Show Season 2 Complete 1080p"), { kind: "season", season: 2 });
  assert.deepEqual(packScope("Show.S01-S05.1080p.BluRay"), { kind: "seasons", first: 1, last: 5 });
  assert.deepEqual(packScope("Show Seasons 1 to 3 1080p"), { kind: "seasons", first: 1, last: 3 });
  assert.deepEqual(packScope("Show S01–S04 1080p"), { kind: "seasons", first: 1, last: 4 });
  assert.deepEqual(packScope("Show.Complete.Series.1080p"), { kind: "series" });
  assert.deepEqual(packScope("Show All Seasons 1080p"), { kind: "series" });
  assert.deepEqual(packScope("Show 1080p WEB-DL"), { kind: "unknown" });
});

test("scope filtering drops episodes and other seasons but keeps unlabelled titles for file checks", () => {
  assert.equal(scopeMayInclude(packScope("Show.S01E05.1080p"), 1), false);
  assert.equal(scopeMayInclude(packScope("Show.S02.1080p"), 1), false);
  assert.equal(scopeMayInclude(packScope("Show.S02.1080p"), 2), true);
  assert.equal(scopeMayInclude(packScope("Show.S01-S05.1080p"), 3), true);
  assert.equal(scopeMayInclude(packScope("Show.S01-S05.1080p"), 6), false);
  assert.equal(scopeMayInclude(packScope("Show.Complete.Series"), 9), true);
  assert.equal(scopeMayInclude(packScope("Show 1080p"), 1), true);
});

test("size is judged per episode, so a 100 GB pack of 100 one-hour episodes is acceptable", () => {
  const aired = season(1, 100);
  const covered = packCoverage(files(1, 100, GB), aired, fit("Show.S01.1080p.WEB-DL"));
  assert.equal(covered.length, 100);
  assert.equal(coverageTier(covered, aired, 1), "season");
  // Oversized or undersized per-episode files are rejected individually.
  assert.equal(packFileFit("Show.S01.1080p", { id: 1, name: "Show.S01E01.1080p.mkv", size: 5 * GB }, DEFAULT_STREAMING_PROFILE, { runtimeMinutes: 60 }), null);
  assert.equal(packFileFit("Show.S01.1080p", { id: 1, name: "Show.S01E01.1080p.mkv", size: 0.2 * GB }, DEFAULT_STREAMING_PROFILE, { runtimeMinutes: 60 }), null);
});

test("1080p is the standard: 720p and unlabelled files never become long-term links", () => {
  const file = (name) => ({ id: 1, name, size: GB });
  assert.equal(packFileFit("Show.S01.720p.WEB-DL", file("Show.S01E01.720p.mkv"), DEFAULT_STREAMING_PROFILE, { runtimeMinutes: 60 }), null);
  assert.equal(packFileFit("Show.S01.WEB-DL", file("Show.S01E01.mkv"), DEFAULT_STREAMING_PROFILE, { runtimeMinutes: 60 }), null);
  assert.equal(typeof packFileFit("Show.S01.1080p.WEB-DL", file("Show.S01E01.mkv"), DEFAULT_STREAMING_PROFILE, { runtimeMinutes: 60 }), "number");
  assert.equal(typeof packFileFit("Show.S01.WEB-DL", file("Show.S01E01.1080p.mkv"), DEFAULT_STREAMING_PROFILE, { runtimeMinutes: 60 }), "number");
});

test("coverage needs a distinct numbered file per episode and reads multi-season folders", () => {
  const aired = [...season(1, 3), ...season(2, 3)];
  const pack = [...files(1, 3, GB, "Show/Season 1/"), ...files(2, 3, GB, "Show/Season 2/")];
  const covered = packCoverage(pack, aired, fit("Show.S01-S02.1080p"));
  assert.deepEqual(covered.map(entry => `${entry.season}:${entry.episode}`), ["1:1", "1:2", "1:3", "2:1", "2:2", "2:3"]);
  // A season label alone proves nothing; unnumbered files cover nothing.
  const unnumbered = [{ id: 1, name: "Show/Season 1/Pilot.1080p.mkv", size: GB }, { id: 2, name: "Show/Season 1/Second.1080p.mkv", size: GB }];
  assert.equal(packCoverage(unnumbered, season(1, 2), fit("Show.S01.1080p")).length, 0);
  // One file cannot stand in for two episodes: the second would start at the first.
  const double = [{ id: 7, name: "Show.S01E01.and.S01E02.1080p.mkv", size: GB }];
  assert.equal(packCoverage(double, season(1, 2), fit("Show.S01.1080p")).length, 0);
});

test("tiers: full series beats multi-season beats season beats partial; one episode is no pack", () => {
  const aired = [...season(1, 4), ...season(2, 4), ...season(3, 4)];
  const cover = (pack) => packCoverage(pack, aired, fit("Show.1080p.WEB-DL"));
  assert.equal(coverageTier(cover([...files(1, 4), ...files(2, 4), ...files(3, 4)]), aired, 2), "series");
  assert.equal(coverageTier(cover([...files(1, 4), ...files(2, 4)]), aired, 2), "seasons");
  assert.equal(coverageTier(cover(files(2, 4)), aired, 2), "season");
  assert.equal(coverageTier(cover(files(2, 3)), aired, 2), "partial");
  assert.equal(coverageTier(cover(files(2, 1)), aired, 2), null);
  assert.equal(coverageTier(cover(files(1, 4)), aired, 2), null, "a pack without the target season does not qualify");
  // Specials (season 0) are never required for a complete season or series.
  const withSpecials = [{ season: 0, episode: 1, runtimeMinutes: 60 }, ...aired];
  assert.equal(coverageTier(cover([...files(1, 4), ...files(2, 4), ...files(3, 4)]), withSpecials, 1), "series");
});

test("a partial pack is adopted while a season airs and a complete pack replaces it later", () => {
  // Airing: only five of ten planned episodes have aired, and the pack has four of them.
  const airing = season(1, 5);
  const partial = packCoverage(files(1, 4), airing, fit("Show.S01.1080p"));
  assert.equal(coverageTier(partial, airing, 1), "partial");
  // Ended: the full season pack outranks the partial pack even when the partial fits better.
  const ended = season(1, 10);
  const lean = packCoverage(files(1, 4, GB), ended, fit("Show.S01.1080p"));
  const full = packCoverage(files(1, 10, 1.8 * GB), ended, fit("Show.S01.1080p"));
  const ranked = rankPacks([
    { name: "partial", tier: coverageTier(lean, ended, 1), covered: lean, index: 0 },
    { name: "complete", tier: coverageTier(full, ended, 1), covered: full, index: 1 },
  ]);
  assert.deepEqual(ranked.map(pack => pack.name), ["complete", "partial"]);
});

test("within a tier, more episodes win, then better per-file fit, then search order", () => {
  const aired = season(1, 6);
  const cover = (count, size) => packCoverage(files(1, count, size), aired, fit("Show.S01.1080p"));
  const ranked = rankPacks([
    { name: "three", tier: "partial", covered: cover(3, GB), index: 0 },
    { name: "five-large", tier: "partial", covered: cover(5, 1.9 * GB), index: 1 },
    { name: "five-ideal", tier: "partial", covered: cover(5, GB), index: 2 },
    { name: "five-ideal-later", tier: "partial", covered: cover(5, GB), index: 3 },
  ]);
  assert.deepEqual(ranked.map(pack => pack.name), ["five-ideal", "five-ideal-later", "five-large", "three"]);
});

test("a pack never replaces a higher-resolution link", () => {
  assert.equal(notLowerResolution("Show.S01E01.1080p.mkv", "Show.S01E01.1080p.WEB-DL.mkv"), true);
  assert.equal(notLowerResolution("Show.S01E01.2160p.mkv", "Show.S01E01.1080p.mkv"), true);
  assert.equal(notLowerResolution("Show.S01E01.720p.mkv", "Show.S01E01.1080p.mkv"), false);
  assert.equal(notLowerResolution("Show.S01E01.1080p.mkv", "Show.S01E01.2160p.mkv"), false);
});

test("searches follow the tier order for ended and airing shows", () => {
  assert.deepEqual(packSearchQueries("Show", 2, true), ["Show complete", "Show", "Show S02"]);
  assert.deepEqual(packSearchQueries("Show", 2, false), ["Show S02", "Show"]);
});

test("files holding several episodes are recognised by name", () => {
  for (const name of ["Show.S01E01-E02.1080p.mkv", "Show.S01E01E02.mkv", "Show.S01E01-03.1080p.mkv", "Show S01E24-E25 Name (1080p).mkv", "Show - 1x16 & 1x17 - Name.mkv", "Show.S01E01.and.S01E02.mkv", "Pack/Show.S01E01.E02.mkv"]) {
    assert.equal(holdsSeveralEpisodes(name), true, name);
  }
  for (const name of ["Show.S01E01.mkv", "Show.S01E01-1080p.mkv", "Show.S01E01-10bit.mkv", "Show.S01E05 - 100 Ways.mkv", "Show.S01E09-GROUP.mkv", "Show.S01-S03/Show.S02E01.mkv", "Show.S01E05.E.T.mkv"]) {
    assert.equal(holdsSeveralEpisodes(name), false, name);
  }
});
