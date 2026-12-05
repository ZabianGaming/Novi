import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";

const originalAuthDisabled = process.env.NOVI_AUTH_DISABLED_FOR_TESTS;
process.env.NOVI_AUTH_DISABLED_FOR_TESTS = "1";
const root = await mkdtemp(join(tmpdir(), "novi-local-playback-compat-"));
const database = createLocalD1(join(root, "novi.sqlite3"));

after(async () => {
  database.close();
  await rm(root, { recursive: true, force: true });
  if (originalAuthDisabled === undefined) delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS; else process.env.NOVI_AUTH_DISABLED_FOR_TESTS = originalAuthDisabled;
});

test("local MKV assets with EAC3 audio prefer compatible HLS delivery", async () => {
  const { ensureNoviSchema } = await import("../modules/persistence.ts");
  const { localAssetPrefersCompatibleDelivery } = await import("../modules/library/playback-compatibility.ts");
  const assetId = "66666666-6666-4666-8666-666666666666";
  globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: database };
  await ensureNoviSchema(database);
  await database.batch([
    database.prepare("INSERT INTO media_assets (id, tvdb_id, media_type, scope, state, container, created_at, updated_at) VALUES (?, 1267, 'movie', 'title', 'stored', 'matroska,webm', ?, ?)").bind(assetId, new Date().toISOString(), new Date().toISOString()),
    database.prepare("INSERT INTO media_files (id, asset_id, storage_kind, storage_key, file_name, size, media_type, created_at) VALUES (?, ?, 'local', 'Avengers Endgame.mkv', ?, 1000, 'video/x-matroska', ?)").bind(`${assetId}:file`, assetId, "Avengers Endgame (2019) - [EAC3 Atmos 5.1][h264].mkv", new Date().toISOString()),
    database.prepare("INSERT INTO media_streams (id, asset_id, stream_index, codec_type, codec_name) VALUES (?, ?, 0, 'video', 'h264')").bind(`${assetId}:0`, assetId),
    database.prepare("INSERT INTO media_streams (id, asset_id, stream_index, codec_type, codec_name) VALUES (?, ?, 1, 'audio', 'eac3')").bind(`${assetId}:1`, assetId),
  ]);
  assert.equal(await localAssetPrefersCompatibleDelivery(assetId), true);
});
