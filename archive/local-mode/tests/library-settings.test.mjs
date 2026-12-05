import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_LIBRARY_LAYOUT } from "../modules/library/layout.ts";
import { normalizeConcurrency, parseLibrarySettings } from "../modules/library/settings.ts";

test("an empty settings table yields safe defaults", () => {
  const settings = parseLibrarySettings({});
  assert.deepEqual(settings.layout, DEFAULT_LIBRARY_LAYOUT);
  assert.equal(settings.keepDefault, "none");
  assert.equal(settings.concurrency, 2);
  assert.equal(settings.stagingPath, "");
});

test("stored values override the defaults", () => {
  const layout = { ...DEFAULT_LIBRARY_LAYOUT, movie: { folder: "films", template: "{Title}/{Title}{ext}" } };
  const settings = parseLibrarySettings({ library_layout: JSON.stringify(layout), library_staging_path: "D:/Novi/Staging", library_keep_default: "all", library_concurrency: "5" });
  assert.equal(settings.layout.movie.folder, "films");
  assert.equal(settings.keepDefault, "all");
  assert.equal(settings.concurrency, 5);
  assert.equal(settings.stagingPath, "D:/Novi/Staging");
});

test("corrupt stored settings fall back to defaults instead of breaking the server", () => {
  const settings = parseLibrarySettings({ library_layout: "{not json", library_keep_default: "sometimes", library_concurrency: "banana" });
  assert.deepEqual(settings.layout, DEFAULT_LIBRARY_LAYOUT);
  assert.equal(settings.keepDefault, "none");
  assert.equal(settings.concurrency, 2);
});

test("a stored layout that no longer validates falls back to defaults", () => {
  const settings = parseLibrarySettings({ library_layout: JSON.stringify({ movie: { folder: "/etc", template: "{Title}{ext}" } }) });
  assert.deepEqual(settings.layout, DEFAULT_LIBRARY_LAYOUT);
});

test("concurrency is clamped to a range one machine can survive", () => {
  assert.equal(normalizeConcurrency(0), 1);
  assert.equal(normalizeConcurrency(1), 1);
  assert.equal(normalizeConcurrency(8), 8);
  assert.equal(normalizeConcurrency(99), 8);
  assert.equal(normalizeConcurrency(2.7), 2);
  assert.equal(normalizeConcurrency(undefined), 2);
  assert.equal(normalizeConcurrency("3"), 3);
});

test("a stored layout without bases still parses, defaulting them to empty", () => {
  const legacy = { movie: { folder: "movies", template: "{Title}/{Title}{ext}" }, series: { folder: "tv", template: "{Title}/{Title}{ext}" }, audiobook: { folder: "audiobooks", template: "{Title}/{Title}{ext}" } };
  const settings = parseLibrarySettings({ library_layout: JSON.stringify(legacy) });
  assert.equal(settings.layout.movie.base, "");
  assert.equal(settings.layout.movie.folder, "movies");
});
