import test from "node:test";
import assert from "node:assert/strict";
import { selectBackdrop } from "../modules/tvdb/backdrop.ts";
const types = [{ id: 3, name: "Series Backgrounds", recordType: "series" }, { id: 15, name: "Movie Backgrounds", recordType: "movie" }, { id: 1, name: "Series Posters", recordType: "series" }];
test("backdrops use full-size landscape backgrounds and prefer text-free artwork", () => {
  const plain = { image: "/full.jpg", thumbnail: "/thumb.jpg", width: 1920, height: 1080, type: 3, includesText: false };
  assert.equal(selectBackdrop([{ ...plain, image: "/logo.jpg", width: 3840, height: 2160, includesText: true }, plain], types, "series"), plain);
  assert.equal(selectBackdrop([{ ...plain, type: 15 }], types, "movie")?.image, "/full.jpg");
});
test("backdrops reject posters, small previews, banners, wrong entities and missing dimensions", () => {
  const base = { image: "/image.jpg", width: 1920, height: 1080, type: 3 };
  for (const invalid of [{ ...base, type: 1 }, { ...base, width: 600, height: 338 }, { ...base, height: 200 }, { ...base, width: undefined }, { ...base, type: 15 }]) {
    assert.equal(selectBackdrop([invalid], types, "series"), null);
  }
});
