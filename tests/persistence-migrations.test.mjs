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
    assert.deepEqual(migrations.map((row) => row.id), ["20260825_legacy_columns", "20260826_durable_job_claims", "20260826_durable_jobs", "20260826_library_inventory", "20260826_media_capabilities"]);
    const columns = (await database.prepare("PRAGMA table_info('media_streams')").all()).results.map((row) => row.name);
    assert.ok(columns.includes("color_transfer"));
    assert.ok(columns.includes("disposition_forced"));
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});
