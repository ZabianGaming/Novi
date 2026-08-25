import assert from "node:assert/strict";
import { test } from "node:test";
import { animeAudioTier, animeUpgradeDue, matchesAbsoluteEpisode, needsAnimeAudioUpgrade } from "../modules/acquisition/anime.ts";
import { rankBrowserCandidates } from "../modules/acquisition/playback-profile.ts";
import { BUILT_IN_SEARCH_PROFILES } from "../modules/profiles/search-profiles.ts";

const candidate = (title, size, seeders = 10) => ({ providerId: "fixture", providerName: "Fixture", protocol: "native", resultId: title, title, publishedAt: null, size, categories: [5070], seeders, peers: null, grabs: null, sourceUrl: `magnet:?xt=${title}` });

test("Dual and explicit English audio are recognized without mistaking English subtitles for a dub", () => {
  assert.equal(animeAudioTier("Show S01E01 Dual Audio 1080p"), 2);
  assert.equal(animeAudioTier("Show - 01 English Dubbed"), 2);
  assert.equal(animeAudioTier("Show - 01 ENG SUB 1080p"), 1);
  assert.equal(animeAudioTier("[SubsPlease] Show - 01 [1080p]"), 1);
});

test("anime audio tier wins before every quality, size, and seeder preference", () => {
  const japanese4k = candidate("Show - 01 Japanese Audio 2160p Remux", 30 * 1024 ** 3, 5000);
  const dual720 = candidate("Show - 01 Dual Audio 720p", 600 * 1024 ** 2, 1);
  for (const profile of BUILT_IN_SEARCH_PROFILES) assert.equal(rankBrowserCandidates([japanese4k, dual720], profile, { isAnime: true })[0], dual720);
  assert.equal(rankBrowserCandidates([japanese4k, dual720], BUILT_IN_SEARCH_PROFILES[2], { isAnime: false })[0], japanese4k);
});

test("absolute anime episode forms are recognized without confusing resolutions", () => {
  assert.equal(matchesAbsoluteEpisode("[Group] Show - 15 [1080p].mkv", 15), true);
  assert.equal(matchesAbsoluteEpisode("Show EP015v2 WEB.mkv", 15), true);
  assert.equal(matchesAbsoluteEpisode("Show S02E03 1080p.mkv", 15), false);
  assert.equal(matchesAbsoluteEpisode("Show - 14 [1080p].mkv", 15), false);
});

test("Japanese retained files remain upgradeable while Dual Audio completes the profile", () => {
  assert.equal(needsAnimeAudioUpgrade([1, 2]), true);
  assert.equal(needsAnimeAudioUpgrade([2, 2]), false);
  assert.equal(animeUpgradeDue(["2026-08-25T10:00:00Z"], Date.parse("2026-08-25T15:00:00Z")), false);
  assert.equal(animeUpgradeDue(["2026-08-25T10:00:00Z"], Date.parse("2026-08-25T16:00:00Z")), true);
});
