import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";
import { D1LibraryItemRepository } from "../modules/media-items/repository.ts";
import { backfillCanonicalLibrary } from "../modules/media-items/backfill.ts";
import { itemId } from "../modules/domain/ids.ts";
import { toPublicMediaSource } from "../modules/media-sources/types.ts";
import { sanitizeActivityDetail } from "../modules/observability/types.ts";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "novi-canonical-"));
  const database = createLocalD1(join(root, "novi.sqlite3"));
  await ensureNoviSchema(database);
  return { database, close: async () => { database.close(); await rm(root, { recursive: true, force: true }); } };
}

test("branded identifiers reject paths, URLs, and whitespace", () => {
  assert.equal(itemId("item_movie_tvdb_42"), "item_movie_tvdb_42");
  for (const unsafe of ["../movie", "https://provider.invalid/file", "item with spaces", ""]) assert.throws(() => itemId(unsafe));
});

test("public source DTOs omit source ownership and cannot contain worker open handles", () => {
  const source = { id: "source_local_one", itemId: "item_movie_tvdb_42", provider: "local", protocol: "file", displayName: "Movie", container: "mp4", size: 10, durationSeconds: 20, overallBitRate: 4, seekable: true, requiresOpening: false, supportsRange: true, available: true, fingerprint: "abc", probeVersion: 1, streams: [{ id: "stream_one", sourceId: "source_local_one", index: 0, type: "video", codec: "h264", profile: null, level: null, bitRate: null, bitDepth: 8, width: 1920, height: 1080, frameRate: 24, channels: null, sampleRate: null, language: null, title: null, isDefault: true, isForced: false, isHearingImpaired: false, isAttachment: false }] };
  const json = JSON.stringify(toPublicMediaSource(source));
  assert.doesNotMatch(json, /sourceId.*source_local_one.*index/);
  assert.doesNotMatch(json, /input|closeToken|signedUrl|storageKey/);
});

test("activity detail redacts operational secrets and filesystem locations", () => {
  assert.deepEqual(sanitizeActivityDetail({ reason: "ready", sourcePath: "C:\\Media\\Movie.mkv", signedUrl: "https://secret", token: "abc" }), { reason: "ready", sourcePath: "[redacted]", signedUrl: "[redacted]", token: "[redacted]" });
});

test("canonical repository round-trips items and external identity", async () => {
  const { database, close } = await fixture();
  try {
    const repository = new D1LibraryItemRepository(database);
    const now = new Date().toISOString();
    const item = { id: itemId("item_movie_tvdb_42"), kind: "movie", parentId: null, preferredTitle: "The Answer", sortTitle: "answer, the", year: 2026, indexNumber: null, parentIndexNumber: null, runtimeSeconds: 7200, state: "active", metadataRevision: 1, createdAt: now, updatedAt: now };
    await repository.upsert(item);
    await repository.putExternalId({ itemId: item.id, provider: "tvdb", externalId: "42", createdAt: now, updatedAt: now });
    assert.deepEqual(await repository.get(item.id), item);
    assert.equal((await repository.findByExternalId("tvdb", "42"))?.id, item.id);
  } finally { await close(); }
});

test("legacy backfill is bounded, resumable, and idempotent", async () => {
  const { database, close } = await fixture();
  try {
    const now = new Date().toISOString();
    await database.prepare("INSERT INTO acquisitions (id, tvdb_id, media_type, title, scope, query, mode, state, created_at, updated_at) VALUES ('acq', 42, 'movie', 'The Answer', 'title', 'answer', 'stream', 'stored', ?, ?)").bind(now, now).run();
    await database.prepare("INSERT INTO media_assets (id, tvdb_id, media_type, scope, state, duration, container, checksum, acquisition_id, created_at, updated_at) VALUES ('asset-a', 42, 'movie', 'title', 'stored', 7200, 'mp4', 'sha256:one', 'acq', ?, ?)").bind(now, now).run();
    await database.prepare("INSERT INTO media_files (id, asset_id, storage_kind, storage_key, file_name, size, created_at) VALUES ('file-a', 'asset-a', 'local', 'private-path', 'Movie.mp4', 100, ?)").bind(now).run();
    const first = await backfillCanonicalLibrary(database, 1);
    const second = await backfillCanonicalLibrary(database, 1);
    assert.equal(first.processed, 1);
    assert.equal(second.processed, 0);
    assert.equal(second.complete, true);
    assert.equal((await database.prepare("SELECT count(*) AS count FROM library_items").first()).count, 1);
    assert.equal((await database.prepare("SELECT provider_key AS providerKey FROM media_sources").first()).providerKey, "asset-a");
    assert.equal((await database.prepare("SELECT source_id AS sourceId FROM media_files WHERE id = 'file-a'").first()).sourceId, "source_local_file_a");
  } finally { await close(); }
});
