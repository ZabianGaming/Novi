import assert from "node:assert/strict";
import { test } from "node:test";
import { bulkProgressPayload } from "../modules/playback/bulk.ts";

const now = "2026-08-24T12:00:00.000Z";
const one = { tvdbId: 9, mediaType: "series", name: "Show", year: null, seasonNumber: 1, episodeNumber: 1 };
const two = { tvdbId: 9, mediaType: "series", name: "Show", year: null, seasonNumber: 1, episodeNumber: 2 };

test("marking watched produces one completed item per episode", () => {
  const payload = bulkProgressPayload([one, two], true, [], now);
  assert.equal(payload.items.length, 2);
  assert.equal(payload.removedKeys.length, 0);
  for (const item of payload.items) { assert.equal(item.completed, true); assert.equal(item.watchedAt, now); }
  assert.deepEqual(payload.items.map((item) => item.key), ["series:9:s1:e1", "series:9:s1:e2"]);
});

test("marking watched preserves a known runtime so progress bars stay honest", () => {
  const existing = [{ key: "series:9:s1:e1", durationSeconds: 1800, positionSeconds: 400, playbackHref: "/watch/1/2" }];
  const payload = bulkProgressPayload([one], true, existing, now);
  assert.equal(payload.items[0].durationSeconds, 1800);
  assert.equal(payload.items[0].positionSeconds, 1800);
  assert.equal(payload.items[0].playbackHref, "/watch/1/2");
});

test("marking unwatched removes keys instead of writing zeroed items", () => {
  const payload = bulkProgressPayload([one, two], false, [], now);
  assert.equal(payload.items.length, 0);
  assert.deepEqual(payload.removedKeys, ["series:9:s1:e1", "series:9:s1:e2"]);
});

test("an empty selection is a no-op, not a request", () => {
  const payload = bulkProgressPayload([], true, [], now);
  assert.equal(payload.items.length, 0);
  assert.equal(payload.removedKeys.length, 0);
});

test("a movie key has no season or episode segment", () => {
  const payload = bulkProgressPayload([{ tvdbId: 4, mediaType: "movie", name: "Film", year: null }], true, [], now);
  assert.equal(payload.items[0].key, "movie:4");
});
