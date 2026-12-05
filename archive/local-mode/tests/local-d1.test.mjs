import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";

const root = await mkdtemp(join(tmpdir(), "novi-local-d1-"));
const database = createLocalD1(join(root, "novi.sqlite3"));

after(async () => { database.close(); await rm(root, { recursive: true, force: true }); });

test("the local SQLite adapter satisfies Novi's D1 persistence contract", async () => {
  await ensureNoviSchema(database);
  await database.prepare("INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?)").bind("platform", "windows", "2026-08-25T00:00:00.000Z").run();
  assert.deepEqual(await database.prepare("SELECT key, value FROM server_settings WHERE key = ?").bind("platform").first(), { key: "platform", value: "windows" });
  assert.deepEqual((await database.prepare("SELECT key FROM server_settings").all()).results, [{ key: "platform" }]);
});

test("local D1 batches commit together", async () => {
  await database.batch([
    database.prepare("INSERT INTO native_indexer_settings (id, enabled, priority, updated_at) VALUES (?, ?, ?, ?)").bind("one", 1, 10, "now"),
    database.prepare("INSERT INTO native_indexer_settings (id, enabled, priority, updated_at) VALUES (?, ?, ?, ?)").bind("two", 1, 20, "now"),
  ]);
  assert.equal((await database.prepare("SELECT id FROM native_indexer_settings ORDER BY priority").all()).results.length, 2);
});

test("local D1 batches roll back on failure", async () => {
  await assert.rejects(database.batch([
    database.prepare("INSERT INTO native_indexer_settings (id, enabled, priority, updated_at) VALUES ('rollback', 1, 30, 'now')"),
    database.prepare("INSERT INTO table_that_does_not_exist (id) VALUES ('fail')"),
  ]));
  assert.equal(await database.prepare("SELECT id FROM native_indexer_settings WHERE id = 'rollback'").first(), null);
});
