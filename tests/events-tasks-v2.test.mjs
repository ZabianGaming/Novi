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
import { clientEvents } from "../modules/events/sse.ts";
import { runDurableTask, TaskCancelledError } from "../modules/jobs/runner.ts";
import { requestTaskCancellation, seedTaskDefinitions } from "../modules/tasks/repository.ts";
import { createDefaultTaskExecutors } from "../modules/tasks/default-executors.ts";
import { TaskWorker } from "../modules/tasks/worker.ts";

async function fixture() { const root = await mkdtemp(join(tmpdir(), "novi-events-")); const database = createLocalD1(join(root, "novi.sqlite3")); await ensureNoviSchema(database); return { database, close: async () => { database.close(); await rm(root, { recursive: true, force: true }); } }; }
function event(id = "event_one") { return { id: eventId(id), type: "library-item-updated.v1", occurredAt: new Date().toISOString(), aggregateType: "library-item", aggregateId: "item_one", actorUserId: null, correlationId: "correlation_one", payload: { itemId: "item_one" } }; }

test("state and its outbox event commit atomically", async () => {
  const { database, close } = await fixture(); try { await commitWithEvent(database, [database.prepare("INSERT INTO server_settings (key,value,updated_at) VALUES ('event-test','ok','now')")], event()); assert.equal((await database.prepare("SELECT value FROM server_settings WHERE key='event-test'").first()).value, "ok"); assert.equal((await new D1OutboxRepository(database).ready()).length, 1); } finally { await close(); }
});

test("outbox consumers are idempotent across repeated dispatch", async () => {
  const { database, close } = await fixture(); try { let calls = 0; const registry = new EventRegistry(); registry.register("library-item-updated.v1", "test-consumer", async () => { calls += 1; }); await new D1OutboxRepository(database).enqueue(event()); await dispatchOutbox(database, registry); await database.prepare("UPDATE event_outbox SET published_at=NULL WHERE id='event_one'").run(); await dispatchOutbox(database, registry); assert.equal(calls, 1); } finally { await close(); }
});

test("a failed event consumer is not acknowledged before its effect succeeds", async () => {
  const { database, close } = await fixture(); try {
    let attempts = 0; const registry = new EventRegistry(); registry.register("library-item-updated.v1", "retrying-consumer", async () => { attempts += 1; if (attempts === 1) throw new Error("temporary"); });
    await new D1OutboxRepository(database).enqueue(event("event_retry"));
    assert.equal((await dispatchOutbox(database, registry)).failed, 1);
    assert.equal((await database.prepare("SELECT count(*) AS count FROM event_consumers WHERE event_id='event_retry'").first()).count, 0);
    await database.prepare("UPDATE event_outbox SET next_attempt_at = ? WHERE id='event_retry'").bind(new Date(0).toISOString()).run();
    assert.equal((await dispatchOutbox(database, registry)).published, 1); assert.equal(attempts, 2);
    assert.equal((await database.prepare("SELECT count(*) AS count FROM event_consumers WHERE event_id='event_retry'").first()).count, 1);
  } finally { await close(); }
});

test("SSE replay uses event id as the tie breaker for equal timestamps", async () => {
  const { database, close } = await fixture(); try {
    const occurredAt = new Date().toISOString();
    await new D1OutboxRepository(database).enqueue({ ...event("event_a"), occurredAt });
    await new D1OutboxRepository(database).enqueue({ ...event("event_b"), occurredAt });
    const replay = await clientEvents(database, "user", false, "event_a");
    assert.deepEqual(replay.map((item) => item.id), ["event_b"]);
  } finally { await close(); }
});

test("device installation ids are scoped to their owning user", async () => {
  const { database, close } = await fixture(); try {
    const stamp = new Date().toISOString();
    const statement = (user) => database.prepare("INSERT INTO devices (id,user_id,name,client,client_version,profile_json,profile_version,last_seen_at,created_at,updated_at) VALUES ('device_shared',?,'Web','Novi','1','{}',1,?,?,?)").bind(user, stamp, stamp, stamp);
    await database.batch([statement("user-one"), statement("user-two")]);
    assert.equal((await database.prepare("SELECT count(*) AS count FROM devices WHERE id='device_shared'").first()).count, 2);
  } finally { await close(); }
});

test("Tasks v2 seeds definitions, enforces monotonic progress, and observes cancellation", async () => {
  const { database, close } = await fixture(); try {
    await seedTaskDefinitions(database); assert.equal((await database.prepare("SELECT count(*) AS count FROM task_definitions").first()).count, 17);
    const completed = await runDurableTask(database, { taskKey: "media.probe", idempotencyKey: "one" }, async ({ heartbeat }) => { await heartbeat(0.8); await heartbeat(0.2); return { ok: true }; });
    assert.equal((await database.prepare("SELECT progress FROM job_runs WHERE id=?").bind(completed.id).first()).progress, 1);
    await assert.rejects(runDurableTask(database, { taskKey: "media.probe", idempotencyKey: "two" }, async ({ throwIfCancelled }) => { const row = await database.prepare("SELECT id FROM job_runs WHERE idempotency_key='two'").first(); await requestTaskCancellation(database, row.id); await throwIfCancelled(); }), TaskCancelledError);
    assert.equal((await database.prepare("SELECT state FROM job_runs WHERE idempotency_key='two'").first()).state, "cancelled");
  } finally { await close(); }
});

test("the production task worker executes queued maintenance work", async () => {
  const { database, close } = await fixture(); try {
    await seedTaskDefinitions(database); const stamp = new Date().toISOString();
    await database.prepare("INSERT INTO job_runs (id,task_key,idempotency_key,state,progress,attempts,available_at,payload_json,created_at,updated_at) VALUES ('run_events','events.dispatch','manual:events','queued',0,0,?,'{}',?,?)").bind(stamp, stamp, stamp).run();
    await new D1OutboxRepository(database).enqueue(event("event_runtime"));
    const results = await new TaskWorker(database, createDefaultTaskExecutors(database), "test-worker").runOnce();
    assert.equal(results[0].state, "completed");
    assert.ok((await database.prepare("SELECT published_at AS publishedAt FROM event_outbox WHERE id='event_runtime'").first()).publishedAt);
    assert.equal((await database.prepare("SELECT count(*) AS count FROM activity_log WHERE event_type='library-item-updated.v1'").first()).count, 1);
  } finally { await close(); }
});
