import assert from "node:assert/strict";
import { test } from "node:test";
import { episodeNumberOf, selectSeasonFiles } from "../modules/acquisition/season-files.ts";

const file = (id, name, size = 1000) => ({ id, name, size, streamable: true });

test("common episode naming is understood", () => {
  assert.equal(episodeNumberOf("Show.S02E07.1080p.mkv", 2), 7);
  assert.equal(episodeNumberOf("Show - s02e07 - Title.mkv", 2), 7);
  assert.equal(episodeNumberOf("Show 2x07 Title.mkv", 2), 7);
  assert.equal(episodeNumberOf("Show.S02E07E08.mkv", 2), 7);
});

test("a file from another season is not claimed", () => {
  assert.equal(episodeNumberOf("Show.S03E07.mkv", 2), null);
  assert.equal(episodeNumberOf("Show 3x07.mkv", 2), null);
});

test("a file with no episode number is not claimed", () => {
  assert.equal(episodeNumberOf("Show.Season.2.Sample.mkv", 2), null);
  assert.equal(episodeNumberOf("readme.txt", 2), null);
});

test("a season pack yields one entry per episode, in order", () => {
  const selected = selectSeasonFiles([file(3, "Show.S02E03.mkv"), file(1, "Show.S02E01.mkv"), file(2, "Show.S02E02.mkv")], 2);
  assert.deepEqual(selected.map((entry) => entry.episodeNumber), [1, 2, 3]);
  assert.deepEqual(selected.map((entry) => entry.file.id), [1, 2, 3]);
});

test("an absolute-numbered anime pack maps back to seasonal episode numbers", () => {
  const map = [{ episodeNumber: 1, absoluteNumber: 13 }, { episodeNumber: 2, absoluteNumber: 14 }, { episodeNumber: 3, absoluteNumber: 15 }];
  const selected = selectSeasonFiles([file(15, "[Group] Show - 15 [1080p].mkv"), file(13, "[Group] Show - 13 [1080p].mkv"), file(14, "Show EP014.mkv")], 2, map);
  assert.deepEqual(selected.map((entry) => [entry.episodeNumber, entry.file.id]), [[1, 13], [2, 14], [3, 15]]);
});

test("when one episode appears twice the larger file wins", () => {
  const selected = selectSeasonFiles([file(1, "Show.S02E01.720p.mkv", 500), file(2, "Show.S02E01.1080p.mkv", 5000)], 2);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].file.id, 2);
});

test("samples, extras, and other seasons are skipped without a blocklist", () => {
  const selected = selectSeasonFiles([
    file(1, "Show.S02E01.mkv"), file(2, "sample.mkv"), file(3, "Show.S03E01.mkv"), file(4, "extras/behind the scenes.mkv"),
  ], 2);
  assert.deepEqual(selected.map((entry) => entry.file.id), [1]);
});

test("non-streamable files are never selected", () => {
  const selected = selectSeasonFiles([{ id: 1, name: "Show.S02E01.mkv", size: 10, streamable: false }], 2);
  assert.deepEqual(selected, []);
});

test("a pack with no recognizable episodes selects nothing, so the caller can fall back", () => {
  assert.deepEqual(selectSeasonFiles([file(1, "Show.Complete.Season.2.mkv")], 2), []);
});
