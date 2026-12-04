import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";
import { readSourceSeed } from "../scripts/seed-cloud-sources.mjs";

test("source seed normalizes stream facts and excludes compatibility placeholders", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-source-seed-")); const filename = join(root, "test.sqlite3"); const db = createLocalD1(filename);
  try {
    await ensureNoviSchema(db); const stamp = new Date().toISOString();
    await db.prepare("INSERT INTO library_items(id,kind,preferred_title,sort_title,state,created_at,updated_at) VALUES('movie','movie','Movie','movie','active',?,?)").bind(stamp, stamp).run();
    await db.prepare("INSERT INTO media_assets(id,tvdb_id,media_type,scope,state,created_at,updated_at) VALUES('asset',42,'movie','title','stored',?,?)").bind(stamp, stamp).run();
    for (const [id, key] of [["source", "asset"], ["placeholder", "cloud-identity:placeholder"]]) await db.prepare("INSERT INTO media_sources(id,item_id,provider,provider_key,protocol,display_name,fingerprint,created_at,updated_at) VALUES(?,'movie','local',?,'file','File','fingerprint',?,?)").bind(id, key, stamp, stamp).run();
    await db.prepare("INSERT INTO media_streams(id,asset_id,stream_index,codec_type,codec_name,disposition_default) VALUES('stream','asset',0,'video','h264',1)").run();
    const seed = readSourceSeed(filename);
    assert.equal(seed.sources.length, 1); assert.equal(seed.sources[0].seekable, true);
    assert.equal(seed.streams.length, 1); assert.equal(seed.streams[0].source_id, "source");
    assert.equal(seed.streams[0].disposition_default, true); assert.ok(!("asset_id" in seed.streams[0]));
    assert.equal((await db.prepare("SELECT count(*) AS n FROM media_sources").first()).n, 2);
  } finally { db.close(); await rm(root, { recursive: true, force: true }); }
});
