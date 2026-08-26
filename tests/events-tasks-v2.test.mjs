import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";
import { eventId } from "../modules/domain/ids.ts";
import { D1OutboxRepository, commitWithEvent } from "../modules/events/outbox-repository.ts";
import { dispatchOutbox } from "../modules/events/outbox.ts";
import { EventRegistry } from "../modules/events/registry.ts";
import { runDurableTask, TaskCancelledError } from "../modules/jobs/runner.ts";
import { requestTaskCancellation, seedTaskDefinitions } from "../modules/tasks/repository.ts";

async function fixture() { const root = await mkdtemp(join(tmpdir(), "novi-events-")); const database = createLocalD1(join(root, "novi.sqlite3")); await ensureNoviSchema(database); return { database, close: async () => { database.close(); await rm(root, { recursive: true, force: true }); } }; }
function event(id = "event_one") { return { id: eventId(id), type: "library-item-updated.v1", occurredAt: new Date().toISOString(), aggregateType: "library-item", aggregateId: "item_one", actorUserId: null, correlationId: "correlation_one", payload: { itemId: "item_one" } }; }

test("state and its outbox event commit atomically", async () => {
  const { database, close } = await fixture(); try { await commitWithEvent(database, [database.prepare("INSERT INTO server_settings (key,value,updated_at) VALUES ('event-test','ok','now')")], event()); assert.equal((await database.prepare("SELECT value FROM server_settings WHERE key='event-test'").first()).value, "ok"); assert.equal((await new D1OutboxRepository(database).ready()).length, 1); } finally { await close(); }
});

test("outbox consumers are idempotent across repeated dispatch", async () => {
  const { database, close } = await fixture(); try { let calls = 0; const registry = new EventRegistry(); registry.register("library-item-updated.v1", "test-consumer", async () => { calls += 1; }); await new D1OutboxRepository(database).enqueue(event()); await dispatchOutbox(database, registry); await database.prepare("UPDATE event_outbox SET published_at=NULL WHERE id='event_one'").run(); await dispatchOutbox(database, registry); assert.equal(calls, 1); } finally { await close(); }
});

test("Tasks v2 seeds definitions, enforces monotonic progress, and observes cancellation", async () => {
  const { database, close } = await fixture(); try {
    await seedTaskDefinitions(database); assert.equal((await database.prepare("SELECT count(*) AS count FROM task_definitions").first()).count, 12);
    const completed = await runDurableTask(database, { taskKey: "media.probe", idempotencyKey: "one" }, async ({ heartbeat }) => { await heartbeat(0.8); await heartbeat(0.2); return { ok: true }; });
    assert.equal((await database.prepare("SELECT progress FROM job_runs WHERE id=?").bind(completed.id).first()).progress, 1);
    await assert.rejects(runDurableTask(database, { taskKey: "media.probe", idempotencyKey: "two" }, async ({ throwIfCancelled }) => { const row = await database.prepare("SELECT id FROM job_runs WHERE idempotency_key='two'").first(); await requestTaskCancellation(database, row.id); await throwIfCancelled(); }), TaskCancelledError);
    assert.equal((await database.prepare("SELECT state FROM job_runs WHERE idempotency_key='two'").first()).state, "cancelled");
  } finally { await close(); }
});
