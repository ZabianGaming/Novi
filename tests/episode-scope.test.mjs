import assert from "node:assert/strict";
import test from "node:test";
import { matchesEpisodeFile, matchesEpisodeRelease, matchesSeasonPack } from "../modules/acquisition/episode-scope.ts";
import { isRelevantRelease } from "../modules/acquisition/release-selection.ts";

const request = { title: "Pokémon", year: "1997", mediaType: "series", imdbId: "tt0168366", query: "Pokémon S05E12", season: 5, episode: 12, absoluteEpisode: 226, isAnime: true };
const relevant = (title, options = {}, providerId = "fixture") => isRelevantRelease({ title, providerId, categories: [5070] }, { ...request, ...options });

test("Pokémon S05E12 admits the observed H264 multi-season release without IMDb correlation", () => {
  assert.equal(relevant("Pokemon.S01-S19.DUBBED.WEBRip.AAC.2.0.x264-SRS"), true);
  assert.equal(relevant("Pokemon.Seasons.1.to.19.1080p.x264"), true);
  assert.equal(relevant("Another.Show.S01-S19.DUBBED.WEBRip.x264"), false);
});

test("episode formats compare numeric season and episode, including explicit structured context", () => {
  for (const marker of ["S05E12", "S5E12", "S005E0012", "5x12", "05x012", "S05.E12"]) {
    assert.equal(relevant(`Pokemon.${marker}.1080p.WEB-DL.x264`), true, marker);
    assert.equal(relevant(`Pokemon.${marker}.1080p.WEB-DL.x264`, { query: "Pokémon" }), true, marker);
  }
  for (const marker of ["S05E120", "S05E121", "S05E11", "S15E12", "S04E12", "5x13"]) {
    assert.equal(relevant(`Pokemon.${marker}.1080p.WEB-DL.x264`), false, marker);
    assert.equal(relevant(`Pokemon.${marker}.1080p.WEB-DL.x264`, {}, "torrentio"), false, marker);
  }
});

test("season ranges must actually contain the target season and cannot override explicit episodes", () => {
  for (const title of ["Show S01-S19", "Show Season 1-19", "Show Seasons 1 to 19", "Show S1 through S19", "Show S01–S19", "Show S05"]) assert.equal(matchesSeasonPack(title, 5), true, title);
  for (const title of ["Show S01-S04", "Show S06-S19", "Show S19-S01", "Show Seasons 5 to 1", "Show S15", "Show S01 S19", "Show S05E13", "Show 5x13"]) assert.equal(matchesEpisodeRelease(title, 5, 12, 226), false, title);
  assert.equal(matchesSeasonPack("Show S01-S19", 20), false);
  assert.equal(matchesEpisodeRelease("Show S01-S19 S05E13", 5, 12, 226), false);
});

test("file selection honors exact episode labels before absolute hints or parent labels", () => {
  assert.equal(matchesEpisodeFile("Season 5/Pokemon.5x12.mp4", 5, 12, 226), true);
  assert.equal(matchesEpisodeFile("Pokemon.S05E12/Pokemon.S05E13.mp4", 5, 12, 226), false);
  assert.equal(matchesEpisodeFile("Pokemon.S05E12/Episode 13.mp4", 5, 12, 226), false);
  assert.equal(matchesEpisodeFile("Pokemon.S05E12/Pokemon.0513.mp4", 5, 12, 226), false);
  assert.equal(matchesEpisodeFile("Pokemon.S05E13 - 226.mp4", 5, 12, 226), false);
  assert.equal(matchesEpisodeFile("Pokemon - 226 [Dual Audio].mp4", 5, 12, 226), true);
  assert.equal(matchesEpisodeFile("Pokemon - 221 [Dual Audio].mp4", 5, 12, 226), false);
  assert.equal(matchesEpisodeFile("Pokemon.0512.mp4", 5, 12, 226), true);
  assert.equal(matchesEpisodeFile("Pokemon.S01-S19.mp4", 5, 12, 226), false);
});

test("pack matching preserves unsafe-content and category gates and does not invent season aliases", () => {
  assert.equal(relevant("Pokemon.S01-S19.x264.exe"), false);
  assert.equal(relevant("Pokemon.Master.Quest.S05E12.1080p.x264"), false);
  assert.equal(isRelevantRelease({ title: "Pokemon.S01-S19.x264", providerId: "fixture", categories: [2000] }, request), false);
  assert.equal(relevant("Pokemon - 226 [Dual Audio]"), true);
  assert.equal(relevant("Pokemon.S05E13 - 226 [Dual Audio]"), false);
});

test("episode titles disambiguate observed Pokemon absolute orders without overriding explicit season/episode", () => {
  const match = name => matchesEpisodeFile(name, 5, 12, 226, "A Parent Trapped!");
  assert.equal(match("Pokemon - 221 - A Parent Trapped! [DarkDream].mkv"), true);
  assert.equal(match("Pokemon_Master_Quest_-_223_-_A_Parent_Trapped.mp4"), true);
  assert.equal(match("Pokemon - 226 - Espeon, Not Included.mkv"), false);
  assert.equal(match("Pokemon_Master_Quest_-_226_-_Nerves_of_Steelix.mp4"), false);
  assert.equal(match("Pokemon.S05E13.A.Parent.Trapped.mkv"), false);
  assert.equal(match("Pokemon - 221 - A Parent.mkv"), false);
});
