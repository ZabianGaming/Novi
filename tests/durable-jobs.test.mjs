import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";
import { runDurableTask } from "../modules/jobs/runner.ts";

test("durable jobs execute an idempotency key once and retain progress", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-jobs-")); const database = createLocalD1(join(root, "novi.sqlite3")); let executions = 0;
  try {
    const first = await runDurableTask(database, { taskKey: "scan", idempotencyKey: "library-1" }, async ({ heartbeat }) => { executions++; await heartbeat(0.5, "Halfway"); return 42; });
    const second = await runDurableTask(database, { taskKey: "scan", idempotencyKey: "library-1" }, async () => { executions++; return 0; });
    assert.equal(first.value, 42); assert.equal(second.executed, false); assert.equal(executions, 1);
    assert.deepEqual(await database.prepare("SELECT state, progress FROM job_runs WHERE id = ?").bind(first.id).first(), { state: "completed", progress: 1 });
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("durable jobs schedule bounded retries after failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-jobs-")); const database = createLocalD1(join(root, "novi.sqlite3"));
  try { await assert.rejects(runDurableTask(database, { taskKey: "probe", idempotencyKey: "asset-1" }, async () => { throw new Error("ffprobe failed"); }), /ffprobe failed/); const row = await database.prepare("SELECT state, attempts, detail FROM job_runs").first(); assert.equal(row.state, "retry"); assert.equal(row.attempts, 1); assert.equal(row.detail, "ffprobe failed"); }
  finally { database.close(); await rm(root, { recursive: true, force: true }); }
});
