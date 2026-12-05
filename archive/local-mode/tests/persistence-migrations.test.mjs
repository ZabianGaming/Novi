import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";

test("schema migrations are versioned and idempotent", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-migrations-"));
  const database = createLocalD1(join(root, "novi.sqlite3"));
  try {
    await ensureNoviSchema(database);
    await ensureNoviSchema(database);
    const migrations = (await database.prepare("SELECT id FROM novi_schema_migrations ORDER BY id").all()).results;
    assert.deepEqual(migrations.map((row) => row.id), ["20260825_legacy_columns", "20260826_device_connection_observations", "20260826_device_identity_scope", "20260826_durable_job_claims", "20260826_durable_jobs", "20260826_durable_transcodes", "20260826_event_audience_delivery", "20260826_jellyfin_architecture_relationships", "20260826_library_inventory", "20260826_media_capabilities", "20260826_playback_runtime_resources", "20260826_transcode_worker_identity", "20260826_verified_backups", "20261006_user_playlists", "20261016_public_playlists", "20261017_cloud_backup_payloads"]);
    const playlistColumns = (await database.prepare("PRAGMA table_info('user_playlists')").all()).results;
    const visibility = playlistColumns.find((column) => column.name === "is_public");
    assert.ok(visibility, "Public playlist migration must add visibility");
    assert.equal(visibility.notnull, 1);
    assert.equal(String(visibility.dflt_value), "0", "Playlists must remain private by default");
    const columns = (await database.prepare("PRAGMA table_info('media_streams')").all()).results.map((row) => row.name);
    assert.ok(columns.includes("color_transfer"));
    assert.ok(columns.includes("disposition_forced"));
    assert.ok(columns.includes("source_id"));
    const tables = (await database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).results.map((row) => row.name);
    for (const table of ["library_items", "external_ids", "media_sources", "devices", "playback_sessions", "transcode_jobs", "transcode_subscriptions", "task_definitions", "task_history", "event_outbox", "event_consumers", "activity_log", "trickplay_sets", "backups", "backup_payloads", "backup_storage_identity", "user_playlists", "user_playlist_items"]) assert.ok(tables.includes(table), `${table} should exist`);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});
