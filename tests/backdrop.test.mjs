import test from "node:test";
import assert from "node:assert/strict";
import { selectBackdrop, selectCardArtwork } from "../modules/tvdb/backdrop.ts";
const types = [{ id: 3, name: "Series Backgrounds", recordType: "series" }, { id: 15, name: "Movie Backgrounds", recordType: "movie" }, { id: 1, name: "Series Posters", recordType: "series" }];
test("backdrops use full-size landscape backgrounds and prefer text-free artwork", () => {
  const plain = { image: "/full.jpg", thumbnail: "/thumb.jpg", width: 1920, height: 1080, type: 3, includesText: false };
  assert.equal(selectBackdrop([{ ...plain, image: "/logo.jpg", width: 3840, height: 2160, includesText: true }, plain], types, "series"), plain);
  assert.equal(selectBackdrop([{ ...plain, type: 15 }], types, "movie")?.image, "/full.jpg");
});

test("home cards prefer English branded landscapes without changing hero selection", () => {
  const plain = { image: "/plain.jpg", width: 1920, height: 1080, type: 3, includesText: false };
  const branded = { ...plain, image: "/english.jpg", includesText: true, language: "eng" };
  const foreign = { ...branded, image: "/foreign.jpg", language: "fra", width: 3840, height: 2160 };
  const selected = selectCardArtwork([plain, foreign, branded], types, "series");
  assert.equal(selected.background, branded);
  assert.equal(selected.includesTitle, true);
  assert.equal(selected.fallback, plain);
  assert.equal(selectBackdrop([plain, branded], types, "series"), plain);
});

test("home cards use separate readable logos over backgrounds and reject wrong types/languages", () => {
  const allTypes = [...types, { id: 23, name: "Series ClearLogo", recordType: "series" }, { id: 24, name: "Movie ClearLogo", recordType: "movie" }];
  const plain = { image: "/plain.jpg", width: 1920, height: 1080, type: 3 };
  const logo = { image: "/logo.png", width: 800, height: 310, type: 23, language: "eng" };
  const selected = selectCardArtwork([plain, { ...logo, language: "jpn", score: 100 }, { ...logo, type: 24, score: 200 }, logo], allTypes, "series");
  assert.equal(selected.background, plain);
  assert.equal(selected.logo, logo);
  assert.equal(selected.includesTitle, false);
  assert.equal(selectCardArtwork([{ ...plain, includesText: true, language: "jpn" }], allTypes, "series").background, null);
  assert.equal(selectCardArtwork([{ ...plain, type: 1 }], allTypes, "series").background, null);
});
test("backdrops reject posters, small previews, banners, wrong entities and missing dimensions", () => {
  const base = { image: "/image.jpg", width: 1920, height: 1080, type: 3 };
  for (const invalid of [{ ...base, type: 1 }, { ...base, width: 600, height: 338 }, { ...base, height: 200 }, { ...base, width: undefined }, { ...base, type: 15 }]) {
    assert.equal(selectBackdrop([invalid], types, "series"), null);
  }
});
