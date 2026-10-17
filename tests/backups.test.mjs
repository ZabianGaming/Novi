import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BackupError, BackupService } from "../modules/backups/service.ts";
import { ensureNoviSchema } from "../modules/persistence.ts";
import { createLocalD1 } from "../services/local-d1.mjs";

test("verified backups restore metadata transactionally and retain a safety backup", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-backup-")); const database = createLocalD1(join(root, "novi.sqlite3"));
  try {
    await ensureNoviSchema(database); const stamp = new Date().toISOString();
    await database.prepare("INSERT INTO library_items (id,kind,preferred_title,sort_title,state,metadata_revision,created_at,updated_at) VALUES ('item_movie_one','movie','Original','original','active',1,?,?)").bind(stamp, stamp).run();
    const service = new BackupService(database); const backup = await service.create("test", "owner"); assert.equal(backup.state, "verified");
    await database.prepare("UPDATE library_items SET preferred_title='Changed'").run();
    await service.restore(backup.id, "owner");
    assert.equal((await database.prepare("SELECT preferred_title AS title FROM library_items WHERE id='item_movie_one'").first()).title, "Original");
    assert.equal((await service.list()).length, 2);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("backup verification detects payload corruption before restore", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-backup-corrupt-")); const database = createLocalD1(join(root, "novi.sqlite3"));
  try {
    const service = new BackupService(database); const backup = await service.create("test");
    await database.prepare("UPDATE backups SET payload_json='{}' WHERE id=?").bind(backup.id).run();
    assert.equal((await service.verify(backup.id)).verified, false);
    await assert.rejects(service.restore(backup.id), (error) => error instanceof BackupError && error.code === "backup_corrupt");
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("backups created before playlists existed still restore successfully", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-backup-legacy-")); const database = createLocalD1(join(root, "novi.sqlite3"));
  try {
    const service = new BackupService(database); const backup = await service.create("legacy fixture");
    const payload = JSON.parse((await service.download(backup.id)).payloadJson);
    delete payload.tables.user_playlists; delete payload.tables.user_playlist_items;
    const json = JSON.stringify(payload); const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json)));
    const checksum = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    await database.prepare("UPDATE backups SET payload_json=?,checksum=? WHERE id=?").bind(json, checksum, backup.id).run();
    await service.restore(backup.id);
    assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM user_playlists").first()).count, 0);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("local backups declare cloud exclusions and cannot restore across cloud authorities", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-backup-cloud-")); const database = createLocalD1(join(root, "novi.sqlite3"));
  const previous = process.env.NOVI_SOURCE_STORE;
  try {
    process.env.NOVI_SOURCE_STORE = "supabase";
    const service = new BackupService(database); const backup = await service.create("cloud boundary");
    const payload = JSON.parse((await service.download(backup.id)).payloadJson);
    assert.equal(payload.storageScope, "local-worker-only");
    assert.ok(payload.excludedCloudStores.includes("SOURCE"));
    await assert.rejects(service.restore(backup.id), (error) => error.code === "cloud_restore_requires_reconciliation");
  } finally { if (previous === undefined) delete process.env.NOVI_SOURCE_STORE; else process.env.NOVI_SOURCE_STORE = previous; database.close(); await rm(root, { recursive: true, force: true }); }
});
