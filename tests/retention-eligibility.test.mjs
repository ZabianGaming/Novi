import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { buildEligibilityPreview } from "../modules/retention/preview.ts";

test("R06/R07 PostgreSQL eligibility and protection boundaries", async t => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const migration of ["202610170002_catalog.sql", "202610170003_sources.sql", "202610170004_job_queues.sql", "202610170005_acquisition_queues.sql", "202610170006_playback_sessions.sql", "202610170009_event_outbox.sql", "202610170010_activity_diagnostics.sql", "202610180017_retention_inventory.sql", "202610180018_retention_jobs_activity_preview.sql", "202610180018_retention_jobs_activity_preview.sql", "202610180019_retention_events_acquisitions.sql", "202610180020_retention_shared_assessments.sql"])
      try { await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8")); }
      catch (error) { throw new Error(`${migration}: ${error.message}; position ${error.position}; internal ${error.internalPosition}; ${error.internalQuery}`, { cause: error }); }
    await db.exec("begin;"); // Stable now() proves exact cutoff comparisons.
    let sequence = 0;
    const query = async server => (await db.query("select novi_retention_preview($1) as report", [server])).rows[0].report;
    const report = async server => buildEligibilityPreview(await query(server), server);
    const category = async (server, name) => (await report(server)).categories.find(row => row.category === name);
    const expect = async (server, name, eligible, reason) => {
      const row = await category(server, name); assert.equal(row.eligibleCount, eligible, `${server}/${name}`);
      assert.equal(row.protectedCount + row.eligibleCount, row.totalCount);
      if (reason) assert.ok(row.protectionReasons.some(entry => entry.code === reason), `${server}: expected ${reason}, got ${JSON.stringify(row.protectionReasons)}`);
      return row;
    };
    async function job(options = {}) {
      const server = `case-${++sequence}`;
      const o = { state: "completed", days: 8, attempts: 1, task: "events.dispatch", history: true, key: `manual:${crypto.randomUUID()}`, ...options };
      await db.query(`insert into novi_task_definitions(server_id,task_key,name,description,default_trigger_json,max_runtime_seconds,max_attempts,concurrency_group)
        values($1,$2,'Task','Test','{"everySeconds":5}',60,5,'events')`, [server, o.task]);
      await db.query(`insert into novi_job_runs(server_id,id,task_key,idempotency_key,concurrency_group,max_attempts,state,attempts,created_at,completed_at,claim_token,lease_expires_at,result_json)
        values($1,'job',$2,$3,'events',5,$4,$5,now()-interval '400 days',now()-$6*interval '1 day',
        case when $4='running' then gen_random_uuid() end,case when $4='running' then now()+interval '1 hour' end,$7::jsonb)`,
        [server, o.task, o.key, o.state, o.attempts, o.days, JSON.stringify(o.result ?? null)]);
      if (o.history) for (let attempt = 1; attempt <= Math.max(1, o.attempts); attempt++) {
        await db.query(`insert into novi_task_history(server_id,job_run_id,task_key,attempt,status,trigger,ended_at,duration_ms,created_at)
          select server_id,id,task_key,$2,$3,'manual',completed_at-case when $2<attempts then interval '1 minute' else interval '0' end,0,created_at from novi_job_runs where server_id=$1`,
          [server, attempt, attempt < o.attempts ? "retry" : o.state]);
      }
      return server;
    }
    async function activity(server, options = {}) {
      const o = { severity: "info", days: 8, task: null, category: "system", event: "maintenance.done", session: null, ...options };
      await db.query(`insert into novi_activity_records(server_id,id,severity,category,event_type,task_run_id,session_id,message,created_at)
        values($1,$2,$3,$4,$5,$6,$7,'Private diagnostic content',now()-$8*interval '1 day')`,
        [server, crypto.randomUUID(), o.severity, o.category, o.event, o.task, o.session, o.days]);
    }

    await t.test("success/failure/recovered policies use final completion with strict cutoffs", async () => {
      await expect(await job(), "jobs", 1);
      const boundary = await job({ days: 7 }); await expect(boundary, "jobs", 0, "retention_period");
      await expect(boundary, "job_history", 0, "retention_period");
      for (const state of ["failed", "cancelled", "dead-letter"]) {
        await expect(await job({ state, days: 90 }), "jobs", 0, "retention_period");
        const old = await job({ state, days: 91 }); await expect(old, "jobs", 1); await expect(old, "job_history", 1);
      }
      const recovered = await job({ attempts: 2, days: 8 }); await expect(recovered, "jobs", 0, "retention_period");
      const old = await job({ attempts: 2, days: 91 }); await expect(old, "jobs", 1); await expect(old, "job_history", 2);
      for (const result of [{ failed: 1 }, { failures: [{}] }, { catalogBridgeUnavailable: true }, { lost: 1 }])
        await expect(await job({ result }), "jobs", 0, "retention_period");
    });
    await t.test("pending, leases, invalid timestamps and incomplete attempt evidence remain held", async () => {
      for (const state of ["queued", "retry", "running"]) await expect(await job({ state, days: 200 }), "jobs", 0, "nonterminal_job");
      await expect(await job({ history: false, days: 200 }), "jobs", 0, "attempt_evidence_incomplete");
      for (const stamp of [null, "infinity", "-infinity", "2999-01-01", "1000-01-01"]) {
        const server = await job(); await db.query("update novi_job_runs set completed_at=$2 where server_id=$1", [server, stamp]);
        await expect(server, "jobs", 0, "invalid_completion_anchor");
      }
      const lease = await job(); await db.query("update novi_job_runs set lease_expires_at=now()+interval '1 hour' where server_id=$1", [lease]);
      await expect(lease, "jobs", 0, "lease_or_claim");
      const gap = await job({ attempts: 2, days: 91 }); await db.query("delete from novi_task_history where server_id=$1 and attempt=1", [gap]);
      await expect(gap, "jobs", 0, "attempt_evidence_incomplete");
      const mismatch = await job(); await db.query("update novi_task_history set task_key='unknown' where server_id=$1", [mismatch]);
      await expect(mismatch, "jobs", 0, "attempt_evidence_incomplete");
    });
    await t.test("known replay formats can age out; custom keys, payloads and future buckets cannot", async () => {
      const epoch = Number((await db.query("select extract(epoch from now()) as n")).rows[0].n);
      const schedule = `schedule:events.dispatch:${Math.floor((epoch - 20*86400)/5)}`;
      await expect(await job({ key: schedule }), "jobs", 1);
      await expect(await job({ task: "acquisition-tick", key: `tick-${Math.floor((epoch-20*86400)/15)}` }), "jobs", 1);
      for (const key of ["custom-permanent-key", "schedule:events.dispatch:NaN", "schedule:events.dispatch:999999999999999", "tick-123"]) {
        await expect(await job({ key }), "jobs", 0, "idempotency_replay_unproven");
      }
      const payload = await job(); await db.query("update novi_job_runs set payload_json='{" + '"customReference":"x"' + "}' where server_id=$1", [payload]);
      await expect(payload, "jobs", 0, "idempotency_replay_unproven");
    });
    await t.test("logical job, activity and retained event references protect parent and all history", async () => {
      const parent = await job({ days: 200 });
      await db.query(`insert into novi_job_runs(server_id,id,task_key,idempotency_key,concurrency_group,max_attempts,parent_run_id)
        values($1,'child','events.dispatch','child','other',5,'job')`, [parent]);
      await expect(parent, "jobs", 0, "job_relationship"); await expect(parent, "job_history", 0, "job_relationship");
      const linked = await job({ days: 200 }); await activity(linked, { task: "job", days: 200 });
      await expect(linked, "jobs", 0, "activity_reference"); await expect(linked, "activity", 1);
      for (const field of ["aggregate", "correlation", "payload"]) {
        const server = await job({ days: 200 });
        const event = field === "aggregate" ? { aggregateType: "task-run", aggregateId: "job" } : field === "correlation" ? { correlationId: "job" } : { payload: { taskRunId: "job" } };
        await db.query("insert into novi_event_outbox(server_id,id,event,audience,created_at,published_at) values($1,'event',$2,'admins',now()-interval '200 days',now()-interval '200 days')", [server, JSON.stringify(event)]);
        await expect(server, "jobs", 0, "event_reference");
      }
    });
    await t.test("activity severity windows are strict and retain recent records", async () => {
      for (const [severity, days] of [["debug",7],["info",7],["warning",30],["error",90]]) {
        const server = `severity-${severity}`; await activity(server, { severity, days });
        await expect(server, "activity", 0, "retention_period");
        await activity(server, { severity, days: days+1 }); await expect(server, "activity", 1, "retention_period");
      }
      await activity("future", { days: -1 }); await expect("future", "activity", 0, "invalid_creation_anchor");
    });
    await t.test("playback, unknown/cross-server references and linked failures stay protected", async () => {
      for (const options of [{ category: " Playback-client " }, { category: " TRANSCODE " }, { event: " Playback-started.v1 " }, { event: "Transcode-failed.v1" }, { session: "missing" }]) {
        const server = `playback-${++sequence}`; await activity(server, { ...options, days: 200 }); await expect(server, "activity", 0, "playback_hold");
      }
      const playback = await job({ task: " playback.expire-sessions ", days: 200 }); await activity(playback, { task: "job", days: 200 });
      await expect(playback, "jobs", 0, "playback_hold"); await expect(playback, "activity", 0, "playback_hold");
      const evidence = await job({ days: 200 }); await activity(evidence, { task: "job", session: "missing", days: 200 });
      await expect(evidence, "jobs", 0, "playback_hold");
      await activity("foreign", { task: "job", days: 200 }); await expect("foreign", "activity", 0, "unknown_task_reference");
      const recentFailure = await job({ attempts: 2, days: 90 }); await activity(recentFailure, { task: "job", days: 200 });
      await expect(recentFailure, "activity", 0, "linked_failure_evidence_period");
      const oldFailure = await job({ attempts: 2, days: 91 }); await activity(oldFailure, { task: "job", days: 200 }); await expect(oldFailure, "activity", 1);
      const active = await job({ state: "retry", days: 200 }); await activity(active, { task: "job", days: 200 });
      await expect(active, "activity", 0, "linked_job_not_safely_terminal");
    });
    await db.exec("commit; set role service_role; begin read only;");
    await t.test("read-only execution, server isolation, permission denial and no raw content", async () => {
      const first = await query("case-1"); const second = await query("case-1");
      assert.deepEqual(first, second); assert.equal(first.categories.find(r => r.category === "jobs").total_count, 1);
      const missing = await report("missing"); assert.ok(missing.categories.every(row => row.totalCount === 0));
      assert.equal(JSON.stringify(first).includes("Private"), false); assert.equal(JSON.stringify(first).includes("manual:"), false);
      assert.equal(buildEligibilityPreview(first, "case-1").canDelete, false);
      await db.exec("rollback; reset role;");
      for (const role of ["anon", "authenticated"]) {
        await db.exec(`set role ${role}`); await assert.rejects(() => query("case-1"), error => error.code === "42501"); await db.exec("reset role;");
      }
      assert.equal((await db.query("select count(*)::int as n from novi_job_runs where server_id='case-1'")).rows[0].n, 1);
    });
  } finally { await db.close(); }
});
