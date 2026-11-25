import assert from "node:assert/strict";
import test from "node:test";
import { isSavedManualSource, savedMediaTargetForItem } from "../modules/playback/manual-source.ts";

const version = (torrent_id, file_id) => ({ id: "v", media_type: "movie", tvdb_id: 1, season: 0, episode: 0, edition: "standard", label: "x", hash: "h", file_path: "f", file_size: null, torrent_id, file_id, updated_at: "" });
const library = (...versions) => async () => ({ versions, defaultEdition: null, truncated: false });
const missing = Object.assign(new Error("migration"), { missingMigration: true });
const isMissing = error => error?.missingMigration === true;

test("item IDs map to saved-version targets", () => {
  assert.deepEqual(savedMediaTargetForItem("item_movie_tvdb_123"), { mediaType: "movie", tvdbId: 123 });
  assert.deepEqual(savedMediaTargetForItem("item_series_tvdb_81189_s5_e3"), { mediaType: "series", tvdbId: 81189, season: 5, episode: 3 });
  for (const id of ["item_local_abc", "item_movie_tvdb_", "item_series_tvdb_1_s1", "x_item_movie_tvdb_1"]) assert.equal(savedMediaTargetForItem(id), null, id);
});

test("manual playback is honoured only for a saved version of the same title and file", async () => {
  const seen = [];
  const list = async target => { seen.push(target); return library(version(10, 2))(); };
  assert.equal(await isSavedManualSource("item_series_tvdb_5_s1_e2", { kind: "torrent", id: 10, fileId: 2 }, list, isMissing), true);
  assert.deepEqual(seen, [{ mediaType: "series", tvdbId: 5, season: 1, episode: 2 }]);
  assert.equal(await isSavedManualSource("item_movie_tvdb_5", { kind: "torrent", id: 10, fileId: 3 }, library(version(10, 2)), isMissing), false, "another file in the same torrent");
  assert.equal(await isSavedManualSource("item_movie_tvdb_5", { kind: "torrent", id: 11, fileId: 2 }, library(version(10, 2)), isMissing), false, "an unsaved torrent");
  assert.equal(await isSavedManualSource("item_movie_tvdb_5", { kind: "web", id: 10, fileId: 2 }, async () => { throw new Error("not listed"); }, isMissing), false, "web downloads are never saved versions");
  assert.equal(await isSavedManualSource("item_local_x", { kind: "torrent", id: 10, fileId: 2 }, async () => { throw new Error("not listed"); }, isMissing), false);
  assert.equal(await isSavedManualSource("item_movie_tvdb_5", { kind: "torrent", id: 10, fileId: 2 }, async () => { throw missing; }, isMissing), false, "no saved-versions migration: normal guards");
  await assert.rejects(isSavedManualSource("item_movie_tvdb_5", { kind: "torrent", id: 10, fileId: 2 }, async () => { throw new Error("outage"); }, isMissing), /outage/);
});

test("the playback route checks the saved version before relaxing any guard", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../app/api/v1/items/[itemId]/playback-info/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /const manualPlayback = input\.manualPlayback/);
  assert.match(source, /let manualPlayback = false;[\s\S]*manualPlayback = await savedManualSourceAllowed\(canonicalId, identity\)[\s\S]*let direct = await getGuardedTorBoxSource/);
});
