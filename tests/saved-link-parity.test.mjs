import assert from "node:assert/strict";
import test from "node:test";
import { scanTitle } from "../Curator/torrent-curation-scan.mjs";
import { linkProblem } from "../Curator/torrent-curation-cleanup.mjs";
import { DEFAULT_STREAMING_PROFILE, savedFileLevel } from "../modules/profiles/streaming-profile.ts";

// Novi must play every link the Curator may save. Playback judges the release and
// file names together (startCuratedWatch); the Curator judges what it is about to save.
const hash = "a".repeat(40);
const asOf = "2027-01-02";
const movie = { tvdbId: 7, name: "Example", titleAliases: [], year: "2020", mediaType: "movie", runtime: 120, released: "2020-01-01", seasons: [] };
const show = { tvdbId: 8, name: "Example Show", titleAliases: [], year: "2019", mediaType: "series", runtime: 45, status: "Continuing", genres: [],
  seasons: [{ seasonNumber: 1, episodes: [{ tvdbId: 81, seasonNumber: 1, episodeNumber: 1, name: "One", aired: "2020-01-01", runtimeMinutes: 45 }] }] };

async function saves(title, release, size) {
  const files = [{ name: `${release}.mkv`, size }];
  const { selections } = await scanTitle(title, { preset: "balanced", asOf, cachedOnly: true,
    search: async () => ({ providers: [], results: [{ title: release, sourceUrl: "magnet:?xt=urn:btih:" + hash, protocol: "native", categories: [], seeders: 9, size }] }),
    cachedFiles: async () => new Map([[hash, files]]) });
  const row = { media_type: title.mediaType, scope: title.mediaType === "movie" ? 0 : 10001, coverage: title.mediaType === "movie" ? [] : [10001], preset: "balanced" };
  return { saved: selections.length > 0, problem: linkProblem(row, release, files, title) };
}

test("the Curator saves exactly the links Novi plays", async () => {
  for (const [title, name, minutes] of [[movie, "Example.2020", 120], [show, "Example.Show.S01E01", 45]]) {
    for (const label of ["2160p", "1080p", "720p", "480p", "WEB-DL"]) for (const perHour of [0.2, 0.5, 1, 2, 2.9, 3.2, 9]) {
      const release = `${name}.${label}.x264`, size = Math.round(perHour * 1e9 * minutes / 60);
      const level = savedFileLevel(`${release} ${release}.mkv`, size, DEFAULT_STREAMING_PROFILE, { mediaType: title.mediaType, individualFile: true, runtimeMinutes: minutes });
      const { saved, problem } = await saves(title, release, size);
      assert.equal(saved, level !== null, `${release} at ${perHour} GB per hour`);
      assert.equal(problem, level === null ? "over" : level === "fallback" ? "fallback" : null, `${release} at ${perHour} GB per hour`);
    }
  }
});
