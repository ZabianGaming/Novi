import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { runDurableTask, TaskCancelledError, TaskDeadlineError, TaskLeaseLostError } from "../modules/jobs/runner.ts";
import { cloudJobStoreEnabled, JobStorageError } from "../modules/jobs/cloud-store.ts";
import { enqueueTask, listTaskDefinitions, listTaskHistory, listTaskRuns, requestTaskCancellation, seedTaskDefinitions, recoverStaleTaskLeases, durableTaskCounts } from "../modules/tasks/repository.ts";
import { enqueueDueTasks } from "../modules/tasks/scheduler.ts";
import { TaskExecutorRegistry, TaskWorker } from "../modules/tasks/worker.ts";
import { durableMetricsSnapshot } from "../modules/observability/metrics.ts";

test("cloud task runner and all queue consumers use authoritative PostgreSQL without local fallback", async (t) => {
  const keys = ["NOVI_JOB_STORE", "NOVI_EVENT_STORE", "NOVI_CATALOG_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
  const originals = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, { NOVI_JOB_STORE: "supabase", SUPABASE_URL: "https://queues.example.test", SUPABASE_SECRET_KEY: "test-service-secret", NOVI_SERVER_ID: "queue-family" });
  const db = freshPGlite();
  const local = { prepare() { throw new Error("Cloud queue touched local storage"); }, batch() { throw new Error("Cloud queue touched local storage"); } };
  const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0].value;
  const row = (key) => scalar("select to_jsonb(r) as value from novi_job_runs r where server_id='queue-family' and idempotency_key=$1", [key]);
  const historyCount = (id) => scalar("select count(*)::integer as value from novi_task_history where server_id='queue-family' and job_run_id=$1", [id]);
  let failCloud = false;
  await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await db.exec(await readFile(new URL("../supabase/migrations/202610170004_job_queues.sql", import.meta.url), "utf8"));
  await db.exec(`create table novi_event_outbox(server_id text,published_at timestamptz,dead_lettered_at timestamptz,next_attempt_at timestamptz,lease_until timestamptz);
    create table novi_catalog_events(server_id text,delivered_at timestamptz);
    grant select on novi_event_outbox,novi_catalog_events to service_role;`);
  await db.exec(await readFile(new URL("../supabase/migrations/202610180014_maintenance_readiness.sql", import.meta.url), "utf8"));
  await db.exec("set role service_role");
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init); const url = new URL(request.url);
    assert.equal(url.origin, "https://queues.example.test");
    assert.equal(request.headers.get("apikey"), "test-service-secret");
    if (failCloud) return Response.json({ code: "UNAVAILABLE", message: "private-storage-failure" }, { status: 400 });
    try {
      if (url.pathname.includes("/rpc/")) {
        const name = url.pathname.split("/").at(-1);
        // Metrics also read playback and device counts; those stores have their own tests.
        if (name === "novi_active_playback_count") return Response.json(3);
        if (name === "novi_device_connection_counts") return Response.json({ lan: 1, public: 2 });
        assert.ok(["novi_maintenance_readiness", "novi_seed_task_definitions", "novi_enqueue_job", "novi_claim_job", "novi_ready_jobs", "novi_heartbeat_job", "novi_finish_job", "novi_cancel_job", "novi_recover_job_leases"].includes(name));
        const args = await request.json();
        assert.equal(args.p_server_id, "queue-family");
        const params = Object.entries(args).map(([key, value]) => ["p_task_keys", "p_keys"].includes(key) ? value : value !== null && typeof value === "object" ? JSON.stringify(value) : value);
        const named = Object.keys(args).map((key, index) => { assert.match(key, /^p_[a-z_]+$/); return `${key}=>$${index + 1}`; });
        if (name === "novi_ready_jobs") return Response.json((await db.query(`select * from public.${name}(${named.join(",")})`, params)).rows);
        return Response.json(await scalar(`select public.${name}(${named.join(",")}) as value`, params));
      }
      const table = url.pathname.split("/").at(-1);
      assert.ok(["novi_task_definitions", "novi_job_runs", "novi_task_history"].includes(table));
      assert.ok(["GET", "HEAD"].includes(request.method));
      const args = []; const conditions = [];
      for (const [key, expression] of url.searchParams) {
        if (["select", "order", "limit"].includes(key)) continue;
        assert.match(key, /^[a-z_]+$/);
        const [operator, ...rest] = expression.split("."); const value = rest.join(".");
        if (operator === "in") {
          const entries = value.slice(1, -1).split(",").map((entry) => entry.replace(/^"|"$/g, ""));
          const placeholders = entries.map((entry) => { args.push(entry); return `$${args.length}`; });
          conditions.push(`${key} in (${placeholders.join(",")})`);
        } else {
          assert.ok(["eq", "lte"].includes(operator));
          args.push(value); conditions.push(`${key}${operator === "eq" ? "=" : "<="}$${args.length}`);
        }
      }
      assert.ok(conditions.some((entry) => entry.startsWith("server_id=")));
      const selection = url.searchParams.get("select") || "*";
      assert.match(selection, /^(\*|[a-z_,]+)$/);
      let sql = `select ${request.method === "HEAD" ? "count(*)::integer as count" : selection} from public.${table} where ${conditions.join(" and ")}`;
      if (request.method !== "HEAD") {
        if (url.searchParams.has("order")) sql += " order by " + url.searchParams.get("order").split(",").map((part) => {
          const [column, direction] = part.split("."); assert.match(column, /^[a-z_]+$/); return `${column} ${direction === "desc" ? "desc" : "asc"}`;
        }).join(",");
        if (url.searchParams.has("limit")) sql += ` limit ${Number(url.searchParams.get("limit"))}`;
      }
      const { rows } = await db.query(sql, args);
      if (request.method === "HEAD") return new Response(null, { headers: { "content-range": `*/${rows[0].count}` } });
      return Response.json(rows);
    } catch (error) { return Response.json({ code: error.code || "TEST_ERROR", message: error.message }, { status: 400 }); }
  };
  try {
    await t.test("idempotent competing execution only runs one worker and commits one history", async () => {
      let release; const blocked = new Promise((resolve) => { release = resolve; });
      let entered; const ready = new Promise((resolve) => { entered = resolve; });
      let calls = 0;
      const first = runDurableTask(local, { taskKey: "custom", idempotencyKey: "one" }, async ({ heartbeat }) => {
        calls++; await heartbeat(0.8); await heartbeat(0.2); entered(); await blocked; return { answer: 42 };
      });
      await ready;
      assert.equal((await runDurableTask(local, { taskKey: "custom", idempotencyKey: "one" }, async () => { calls++; })).executed, false);
      assert.equal((await row("one")).progress, 0.8);
      release();
      const done = await first;
      assert.deepEqual(done.value, { answer: 42 });
      assert.equal(calls, 1);
      assert.equal((await runDurableTask(local, { taskKey: "custom", idempotencyKey: "one" }, async () => { calls++; })).state, "completed");
      assert.equal(await historyCount(done.id), 1);
      assert.deepEqual((await row("one")).result_json, { answer: 42 });
    });

    await t.test("failures retry using stored policy and backoff", async () => {
      const options = { taskKey: "custom", idempotencyKey: "retry", maxAttempts: 2 };
      await assert.rejects(runDurableTask(local, options, async () => { throw new Error("temporary failure"); }), /temporary failure/);
      assert.equal((await row("retry")).state, "retry");
      assert.equal((await runDurableTask(local, options, async () => 1)).executed, false);
      await db.exec("update novi_job_runs set available_at=now()-interval '1 second' where idempotency_key='retry'");
      const done = await runDurableTask(local, options, async () => 7);
      assert.equal(done.value, 7);
      assert.equal(await historyCount(done.id), 2);
    });

    await t.test("cancellation aborts the operation and automatic renewal polls without progress reports", async () => {
      await assert.rejects(runDurableTask(local, { taskKey: "custom", idempotencyKey: "cancel", leaseMs: 1000 }, async ({ signal, throwIfCancelled }) => {
        const run = await row("cancel");
        await requestTaskCancellation(local, run.id);
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
        await throwIfCancelled();
      }), TaskCancelledError);
      const run = await row("cancel");
      assert.equal(run.state, "cancelled");
      assert.equal(await historyCount(run.id), 1);
    });

    await t.test("deadline timer aborts and the database bounds retries", async () => {
      await assert.rejects(runDurableTask(local, { taskKey: "custom", idempotencyKey: "deadline", maxRuntimeMs: 5, maxAttempts: 1 }, async ({ throwIfCancelled }) => {
        await delay(20); await throwIfCancelled();
      }), TaskDeadlineError);
      const run = await row("deadline");
      assert.equal(run.state, "failed"); assert.equal(run.error_code, "deadline-exceeded");
    });

    await t.test("late workers cannot finish or append history after recovery and reassignment", async () => {
      let fresh;
      await assert.rejects(runDurableTask(local, { taskKey: "custom", idempotencyKey: "lost", maxAttempts: 3 }, async () => {
        const run = await row("lost");
        await db.query("update novi_job_runs set lease_expires_at=now()-interval '1 second' where server_id='queue-family' and id=$1", [run.id]);
        assert.equal(await recoverStaleTaskLeases(local, new Date(Date.now() + 1000).toISOString()), 1);
        fresh = await scalar("select novi_claim_job('queue-family',$1,'replacement',60000) as value", [run.id]);
        return "late result";
      }), TaskLeaseLostError);
      assert.equal(await historyCount(fresh.id), 1);
      assert.equal((await row("lost")).state, "running");
      assert.equal(await scalar("select novi_finish_job('queue-family',$1,$2,'completed') as value", [fresh.id, fresh.claim_token]), "completed");
      assert.equal(await historyCount(fresh.id), 2);
    });

    await t.test("scheduler, manual enqueue, worker, admin reads and durable metrics select cloud", async () => {
      process.env.NOVI_EVENT_STORE = "supabase"; process.env.NOVI_CATALOG_STORE = "supabase";
      await seedTaskDefinitions(local);
      assert.equal((await listTaskDefinitions(local)).length, 14);
      const registry = new TaskExecutorRegistry().register("events.dispatch", async (payload, context) => { await context.heartbeat(0.5); return payload; });
      const now = new Date();
      const before = await scalar("select count(*)::integer as value from novi_job_runs");
      for (let i = 0; i < 30; i++) assert.equal(await enqueueDueTasks(local, new Date(now.getTime() + i * 1000), registry.keys()), 0);
      assert.equal(await scalar("select count(*)::integer as value from novi_job_runs"), before, "Idle checks do not create durable jobs");
      await db.exec("reset role; insert into novi_event_outbox values('queue-family',null,null,now()-interval '1 second',null); set role service_role");
      assert.equal(await enqueueDueTasks(local, now, registry.keys()), 1);
      assert.equal(await enqueueDueTasks(local, now, registry.keys()), 0);
      const manual = await enqueueTask(local, { taskKey: "events.dispatch", idempotencyKey: "manual:one", payload: { authoritative: true }, trigger: "manual" });
      const results = await new TaskWorker(local, registry, "production-worker").runOnce(16);
      assert.equal(results.filter((result) => result.state === "completed").length, 2);
      const history = await listTaskHistory(local, "events.dispatch");
      assert.equal(history.length, 2);
      assert.equal(history.find((entry) => entry.jobRunId === manual.id).trigger, "manual");
      assert.ok((await listTaskRuns(local)).some((entry) => entry.id === manual.id && entry.state === "completed"));
      const counts = await durableTaskCounts(local);
      assert.equal(counts.tasks, await scalar("select count(*)::integer as value from novi_job_runs where server_id='queue-family'"));
      const nonJobDatabase = { prepare(sql) {
        assert.doesNotMatch(sql, /job_runs|task_history|task_definitions/);
        return { first: async () => sql.includes("devices") ? { lan: 1, public: 2 } : { value: 3 } };
      } };
      const metrics = await durableMetricsSnapshot(nonJobDatabase);
      assert.equal(metrics.find((metric) => metric.name === "task_runs_total").value, counts.tasks);
      assert.equal(metrics.find((metric) => metric.name === "task_failures_total").value, counts.failures);
    });

    await t.test("unavailability redacts errors and never falls back to local queues", async () => {
      failCloud = true;
      const rejected = (error) => error instanceof JobStorageError && error.status === 503 && !error.message.includes("private-storage-failure");
      await assert.rejects(runDurableTask(local, { taskKey: "custom", idempotencyKey: "outage" }, async () => { assert.fail("Executed during outage"); }), rejected);
      await assert.rejects(listTaskDefinitions(local), rejected);
      await assert.rejects(listTaskRuns(local), rejected);
      await assert.rejects(listTaskHistory(local), rejected);
      await assert.rejects(durableTaskCounts(local), rejected);
      await assert.rejects(requestTaskCancellation(local, crypto.randomUUID()), rejected);
      failCloud = false;
      process.env.NOVI_JOB_STORE = "invalid";
      assert.throws(cloudJobStoreEnabled, JobStorageError);
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(originals)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await db.close();
  }
});
