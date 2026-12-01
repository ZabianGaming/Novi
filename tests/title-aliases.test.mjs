import assert from "node:assert/strict";
import test from "node:test";
import { aliasSearchQuery, englishTitleAliases } from "../modules/acquisition/title-aliases.ts";
import { isRelevantRelease } from "../modules/acquisition/release-selection.ts";

test("English aliases drop the primary title, duplicates and unusable names", () => {
  assert.deepEqual(englishTitleAliases("Lioness", { name: "Lioness", aliases: ["Special Ops: Lioness", "Lioness", "special ops lioness", "", "x", "Операция Львица"] }), ["Special Ops: Lioness"]);
  assert.deepEqual(englishTitleAliases("Lioness", null), []);
  assert.equal(englishTitleAliases("Show", { aliases: Array.from({ length: 20 }, (_, index) => `Show Alias ${index}`) }).length, 6);
});

test("an alias query runs only when a search for the primary title cannot return alias-named releases", () => {
  assert.equal(aliasSearchQuery({ title: "Lioness", query: "Lioness S01E01", titleAliases: ["Special Ops: Lioness"] }), null);
  assert.equal(aliasSearchQuery({ title: "Special Ops: Lioness", query: "Special Ops: Lioness S01E01", titleAliases: ["Lioness"] }), "Lioness S01E01");
  assert.equal(aliasSearchQuery({ title: "Shogun", query: "Shogun S01E01", titleAliases: [] }), null);
  assert.equal(aliasSearchQuery({ title: "Alpha", query: "Something else", titleAliases: ["Beta"] }), null);
});

test("season packs released under an alias stay eligible for playback discovery", () => {
  const input = { title: "Lioness", titleAliases: ["Special Ops: Lioness"], mediaType: "series", season: 1, episode: 1, year: "2023", query: "Lioness S01E01", isAnime: false };
  const release = { title: "Special Ops Lioness S01 720p AMZN WEBRip x264-GalaxyTV", providerId: "thepiratebay", categories: [5000] };
  assert.equal(isRelevantRelease(release, { ...input, cachedPackSearch: true }, "english"), true);
  assert.equal(isRelevantRelease({ ...release, title: "Special Ops Lioness S01E01 720p WEB h264-ETHEL" }, input, "english"), true);
  assert.equal(isRelevantRelease(release, { ...input, titleAliases: undefined, cachedPackSearch: true }, "english"), false);
});
