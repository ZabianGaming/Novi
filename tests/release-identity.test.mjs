import assert from "node:assert/strict";
import test from "node:test";
import { evaluateIndexerRelease, evaluateReleaseIdentity, normalizeReleaseTitle, parseReleaseIdentity } from "../modules/acquisition/release-identity.ts";

test("movie identity is parsed before quality is considered", () => {
  assert.deepEqual(parseReleaseIdentity("Moana.2026.1080p.WEB-DL.H264-AGroup"), { title: "Moana", normalizedTitle: "moana", year: "2026", mediaType: "movie" });
});

test("a series merely containing a one-word movie title is rejected", () => {
  const decision = evaluateIndexerRelease("Te Ao With Moana S07E18 720p WEB-DL AAC2.0 H.264-NTb", { title: "Moana", year: "2026", mediaType: "movie" }, [208], "thepiratebay");
  assert.equal(decision.accepted, false);
  assert.equal(decision.reason, "wrong_category");
  assert.equal(decision.identity.mediaType, "series");
  assert.equal(decision.identity.normalizedTitle, "te ao with moana");
  assert.equal(evaluateReleaseIdentity("Te Ao With Moana S07E18 720p WEB-DL", { title: "Moana", year: "2026", mediaType: "movie" }, [], true).reason, "wrong_media_type");
});

test("movie matching requires the parsed clean title rather than token containment", () => {
  assert.equal(evaluateReleaseIdentity("The Legend of Moana 2026 1080p WEB-DL", { title: "Moana", year: "2026", mediaType: "movie" }).reason, "wrong_title");
  assert.equal(evaluateReleaseIdentity("Moana 2026 1080p WEB-DL", { title: "Moana", year: "2026", mediaType: "movie" }).accepted, true);
});

test("a parsed year must agree with the requested movie year", () => {
  assert.equal(evaluateReleaseIdentity("Moana 2016 1080p BluRay", { title: "Moana", year: "2026", mediaType: "movie" }).reason, "wrong_year");
});

test("clean title matching handles punctuation, joined words, accents, and leading articles", () => {
  assert.equal(normalizeReleaseTitle("Spider-Man: Brand New Day"), normalizeReleaseTitle("Spider Man Brand New Day"));
  assert.equal(normalizeReleaseTitle("The Batman"), normalizeReleaseTitle("Batman"));
  assert.equal(normalizeReleaseTitle("Pokémon"), normalizeReleaseTitle("Pokemon"));
});

test("metadata-addressed Torrentio results can use the requested IMDb identity", () => {
  assert.equal(evaluateIndexerRelease("1080p WEB-DL H264", { title: "Moana", year: "2026", mediaType: "movie", imdbId: "tt1234567" }, [], "torrentio").accepted, true);
});

test("series releases still require the requested series title", () => {
  assert.equal(evaluateIndexerRelease("Example Show S02E03 1080p WEB-DL", { title: "Example Show", mediaType: "series", season: 2, episode: 3 }, [5000], "fixture").accepted, true);
  assert.equal(evaluateIndexerRelease("Another Example Show S02E03 1080p WEB-DL", { title: "Example Show", mediaType: "series", season: 2, episode: 3 }, [5000], "fixture").accepted, false);
});

test("an English TheTVDB alias matches releases named after the show's other title", () => {
  const request = { title: "Lioness", titleAliases: ["Special Ops: Lioness"], mediaType: "series", season: 1, episode: 1 };
  assert.equal(evaluateReleaseIdentity("Special.Ops.Lioness.S01E01.720p.AMZN.WEBRip.x264-GalaxyTV", request).accepted, true);
  assert.equal(evaluateReleaseIdentity("Lioness S01E01 1080p WEB h264-ETHEL", request).accepted, true);
  assert.equal(evaluateReleaseIdentity("Special.Ops.Lioness.S01E01.720p.AMZN.WEBRip.x264-GalaxyTV", { ...request, titleAliases: [] }).reason, "wrong_title");
  assert.equal(evaluateReleaseIdentity("Black Ops Lioness S01E01 720p WEB", request).reason, "wrong_title");
});

test("a year TheTVDB adds to a name matches releases that state it, never another show's", () => {
  const request = { title: "The Flash (2014)", year: null, mediaType: "series", season: 2, episode: 1 };
  for (const name of ["The Flash 2014 S02 1080p BluRay x265-RARBG", "The Flash (2014) Season 2 S02 (1080p BluRay)", "The.Flash.2014.S02E01.1080p.mkv"]) assert.equal(evaluateReleaseIdentity(name, request).accepted, true, name);
  assert.equal(evaluateReleaseIdentity("The.Flash.S02E01.1080p.mkv", request).reason, "wrong_year", "the 1990 show has the same name");
  assert.equal(evaluateReleaseIdentity("The.Flash.S02E01.1080p.mkv", { ...request, context: "The Flash (2014) Season 2" }).accepted, true);
  assert.equal(evaluateReleaseIdentity("The Flash 1990 S02 1080p", { ...request, context: "The Flash (2014)" }).reason, "wrong_year");
  assert.equal(evaluateReleaseIdentity("Arrow 2014 S02 1080p", request).reason, "wrong_title");
  assert.equal(evaluateReleaseIdentity("Blade Runner 2049 2017 1080p", { title: "Blade Runner 2049", year: "2017", mediaType: "movie" }).accepted, true);
});
