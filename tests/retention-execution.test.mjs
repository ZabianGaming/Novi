import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { buildEligibilityPreview } from "../modules/retention/preview.ts";
import { runRetentionBatch, RetentionExecutionError } from "../modules/retention/execution.ts";
import { createDefaultEventRegistry } from "../modules/events/default-registry.ts";
import { EVENT_TYPES } from "../modules/events/registry.ts";

test("R08-R10 PostgreSQL policies, observed anchors and disabled bounded execution", async t => {
  const db = freshPGlite({ postgresqlconf: "max_prepared_transactions=5" });
  const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0].value;
  const preview = async server => buildEligibilityPreview(await scalar("select novi_retention_preview($1) as value", [server]), server);
  const assessment = async (server, category) => (await preview(server)).categories.find(row => row.category === category);
  const execute = (server, categories, limit = 100) => scalar("select novi_retention_execute($1,$2::text[],$3) as value", [server, categories, limit]);
  const enable = (server, categories) => db.query("insert into novi_retention_controls values($1,$2::text[]) on conflict(server_id) do update set enabled_categories=excluded.enabled_categories", [server, categories]);
  const record = (id, state = "searching", extra = {}) => ({ id, title: "Private test title", query: "Private query", state, created_at: "2000-01-01T00:00:00Z", updated_at: "2000-01-01T00:00:00Z", ...extra });
  const queue = (server, id, state, kind = "acquisitions", extra = {}) => db.query("insert into novi_acquisition_queue(server_id,kind,id,record) values($1,$2,$3,$4)", [server, kind, id, record(id, state, extra)]);
  async function ageTerminal(server, days) {
    await db.exec("alter table novi_acquisition_queue disable trigger novi_queue_terminal_anchor");
    try { await db.query("update novi_acquisition_queue set terminal_at=now()-$2*interval '1 day' where server_id=$1", [server, days]); }
    finally { await db.exec("alter table novi_acquisition_queue enable trigger novi_queue_terminal_anchor"); }
  }
  async function event(server, options = {}) {
    const o = { id: crypto.randomUUID(), type: "library-item-updated.v1", days: 8, ack: true, dead: false, pending: false, ...options };
    const value = { id: o.id, type: o.type, occurredAt: "2000-01-01T00:00:00Z", aggregateType: "library-item", aggregateId: "item", correlationId: "test", actorUserId: null, payload: {}, ...o.envelope };
    await db.query(`insert into novi_event_outbox(server_id,id,event,audience,created_at,published_at,dead_lettered_at,attempts)
      values($1,$2,$3,'system',now()-interval '400 days',case when $4 or $5 then null else now()-$6*interval '1 day' end,
      case when $4 then now()-$6*interval '1 day' else null end,case when $4 then 10 else 0 end)`, [server, o.id, value, o.dead, o.pending, o.days]);
    if (o.ack) await db.query(`insert into novi_event_consumers(server_id,event_id,consumer,processed_at)
      values($1,$2,'activity-log.v1',now()-interval '400 days')`, [server, o.id]);
    return o.id;
  }
  async function job(server, days = 8) {
    await db.query(`insert into novi_task_definitions(server_id,task_key,name,description,default_trigger_json,max_runtime_seconds,max_attempts,concurrency_group)
      values($1,'events.dispatch','Test','Test','{}',60,5,'events')`, [server]);
    await db.query(`insert into novi_job_runs(server_id,id,task_key,idempotency_key,concurrency_group,max_attempts,state,attempts,created_at,completed_at)
      values($1,'job','events.dispatch',$2,'events',5,'completed',1,now()-interval '400 days',now()-$3*interval '1 day')`, [server, `manual:${crypto.randomUUID()}`, days]);
    await db.query(`insert into novi_task_history(server_id,job_run_id,task_key,attempt,status,trigger,ended_at,duration_ms,created_at)
      select server_id,id,task_key,1,'completed','manual',completed_at,0,created_at from novi_job_runs where server_id=$1`, [server]);
  }
  const activity = (server, id, task = null, category = "system") => db.query(`insert into novi_activity_records(server_id,id,severity,category,event_type,task_run_id,message,created_at)
    values($1,$2,'info',$4,'maintenance.done',$3,'Private diagnostic',now()-interval '200 days')`, [server, id, task, category]);
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const name of ["202610170002_catalog.sql", "202610170003_sources.sql", "202610170004_job_queues.sql", "202610170005_acquisition_queues.sql", "202610170006_playback_sessions.sql", "202610170009_event_outbox.sql", "202610170010_activity_diagnostics.sql", "202610180017_retention_inventory.sql", "202610180018_retention_jobs_activity_preview.sql"])
      await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
    await queue("legacy", "old", "stored");
    for (let repeat = 0; repeat < 2; repeat++) for (const name of ["202610180019_retention_events_acquisitions.sql", "202610180020_retention_shared_assessments.sql", "202610180021_retention_executor.sql"])
      await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));

    await t.test("observed anchors are additive, trusted, stable for stored, and reset on recovery", async () => {
      assert.equal(await scalar("select terminal_at as value from novi_acquisition_queue where server_id='legacy'"), null);
      await queue("anchors", "new", "stored");
      const stamp = await scalar("select terminal_at::text as value from novi_acquisition_queue where server_id='anchors'");
      assert.ok(Date.parse(stamp) > Date.parse("2026-01-01"));
      await db.exec("update novi_acquisition_queue set record=record||'{\"detail\":\"changed\"}',terminal_at='1000-01-01' where server_id='anchors'");
      assert.equal(await scalar("select terminal_at::text as value from novi_acquisition_queue where server_id='anchors'"), stamp);
      await db.exec("update novi_acquisition_queue set record=record||'{\"state\":\"preparing\"}' where server_id='anchors'");
      assert.equal(await scalar("select terminal_at as value from novi_acquisition_queue where server_id='anchors'"), null);
      await db.exec("update novi_acquisition_queue set record=record||'{\"state\":\"failed\"}' where server_id='anchors'");
      assert.ok(await scalar("select terminal_at is not null as value from novi_acquisition_queue where server_id='anchors'"));
      const token = crypto.randomUUID();
      assert.equal(await scalar("select novi_queue_lease('lease-rpc',$1,'claim') as value", [token]), true);
      assert.equal(await scalar("select novi_queue_write('lease-rpc','acquisitions','insert',$1,$2) as value", [record("rpc"), token]), true);
      assert.equal(await scalar("select novi_queue_write('lease-rpc','acquisitions','update',$1,$2) as value", [{ id: "rpc", state: "stored" }, token]), true);
      await assert.rejects(() => scalar("select novi_queue_write('lease-rpc','acquisitions','update',$1,$2) as value", [{ id: "rpc", terminal_at: "1000-01-01" }, token]));
      await scalar("select novi_queue_lease('lease-rpc',$1,'release') as value", [token]);
    });
    await t.test("acquisitions retain live/recoverable/legacy/leased and unproven asset dependencies", async () => {
      assert.equal((await assessment("legacy", "acquisitions")).protectionReasons[0].code, "missing_terminal_observation");
      for (const [state, extra, expected] of [["preparing", {}, "nonterminal_acquisition"], ["failed", { next_attempt_at: "2099-01-01" }, "recoverable_acquisition"],
        ["failed", { detail: "EXDEV: retry import" }, "recoverable_acquisition"], ["failed", { torbox_job_id: "remote" }, "recoverable_acquisition"],
        ["stored", {}, "asset_dependency_unproven"], ["failed", {}, "asset_dependency_unproven"]]) {
        const server = `queue-${crypto.randomUUID()}`; await queue(server, "q", state, "audiobook_acquisitions", extra); await ageTerminal(server, 200);
        const row = await assessment(server, "acquisitions"); assert.equal(row.eligibleCount, 0); assert.equal(row.protectionReasons[0].code, expected);
      }
      await queue("leased", "q", "stored"); await ageTerminal("leased", 200);
      await scalar("select novi_queue_lease('leased',$1,'claim') as value", [crypto.randomUUID()]);
      assert.equal((await assessment("leased", "acquisitions")).protectionReasons[0].code, "active_queue_lease");
      await queue("recent", "q", "stored"); assert.equal((await assessment("recent", "acquisitions")).protectionReasons[0].code, "retention_period");
    });
    await t.test("delivered events require known receipts; dead letters use a strict 90-day window", async () => {
      await db.exec("begin");
      try {
        await event("boundary", { days: 7 }); assert.equal((await assessment("boundary", "events")).eligibleCount, 0);
        await event("dead-boundary", { dead: true, days: 90, ack: false }); assert.equal((await assessment("dead-boundary", "events")).eligibleCount, 0);
        await event("dead-old", { dead: true, days: 91, ack: false }); assert.equal((await assessment("dead-old", "events")).eligibleCount, 1);
      } finally { await db.exec("commit"); }
      await event("delivered"); assert.equal((await assessment("delivered", "events")).eligibleCount, 1);
      assert.equal((await assessment("delivered", "event_receipts")).eligibleCount, 1);
      await event("no-ack", { ack: false }); assert.equal((await assessment("no-ack", "events")).protectionReasons[0].code, "missing_consumer_ack");
      const unknown = await event("unknown-consumer"); await db.query("insert into novi_event_consumers values('unknown-consumer',$1,'future-consumer',now()-interval '10 days')", [unknown]);
      assert.equal((await assessment("unknown-consumer", "events")).protectionReasons[0].code, "consumer_dependency_unproven");
      await event("pending", { pending: true }); assert.equal((await assessment("pending", "events")).protectionReasons[0].code, "pending_event");
      await event("custom", { id: "custom-id" }); assert.equal((await assessment("custom", "events")).protectionReasons[0].code, "event_replay_unproven");
    });
    await t.test("playback, bridge, lease, activity and replay dependencies remain held", async () => {
      for (const type of ["playback-stopped.v1", "transcode-failed.v1"]) {
        const server = `play-${type}`; await event(server, { type, dead: true, days: 200 });
        assert.equal((await assessment(server, "events")).protectionReasons[0].code, "playback_hold");
      }
      const bridge = await event("bridge"); await db.query("insert into novi_catalog_events values('bridge',$1,'{}',now()-interval '100 days',now())", [bridge]);
      assert.equal((await assessment("bridge", "events")).protectionReasons[0].code, "catalog_bridge_reference");
      await event("event-lease"); await db.exec("update novi_event_outbox set lease_until=now()+interval '1 hour' where server_id='event-lease'");
      assert.equal((await assessment("event-lease", "events")).protectionReasons[0].code, "lease_or_claim");
      const logged = await event("logged"); await activity("logged", `event:${logged}`);
      assert.equal((await assessment("logged", "events")).protectionReasons[0].code, "activity_reference");
      const referenced = await event("referenced"); await event("referenced", { envelope: { correlationId: referenced }, pending: true });
      assert.ok((await assessment("referenced", "events")).protectionReasons.some(row => row.code === "event_reference"));
      for (const days of [20, 91]) {
        const server = `failure-${days}`; await job(server, days);
        await db.query("update novi_job_runs set state='failed' where server_id=$1", [server]);
        await db.query("update novi_task_history set status='failed' where server_id=$1", [server]);
        await event(server, { days, envelope: { aggregateType: "task-run", aggregateId: "job" } });
        const row = await assessment(server, "events");
        assert.equal(row.eligibleCount, days === 91 ? 1 : 0);
        if (days === 20) assert.equal(row.protectionReasons[0].code, "linked_job_evidence_period");
      }
      await job("incomplete-evidence"); await db.exec("delete from novi_task_history where server_id='incomplete-evidence'");
      await event("incomplete-evidence", { envelope: { aggregateType: "task-run", aggregateId: "job" } });
      assert.equal((await assessment("incomplete-evidence", "events")).protectionReasons[0].code, "linked_job_evidence_period");
      const jobRef = await event("job-reference"); await job("job-reference");
      await db.query("update novi_job_runs set payload_json=jsonb_build_object('eventId',$2::text) where server_id=$1", ["job-reference", jobRef]);
      assert.equal((await assessment("job-reference", "events")).protectionReasons[0].code, "job_event_reference");
    });
    await t.test("execution defaults off, validates category scope and denies browser/control writes", async () => {
      await event("off"); assert.equal((await execute("off", ["events"])).status, "disabled");
      for (const [categories, limit] of [[[],100], [["acquisitions"],100], [["job_history"],100], [["events","events"],100], [["events"],101], [["events"],0]])
        await assert.rejects(() => execute("off", categories, limit));
      for (const role of ["anon", "authenticated"]) {
        await db.exec(`set role ${role}`);
        for (const sql of ["select novi_retention_execute('off',array['events'],1)", "select novi_retention_assessments('off')", "select novi_retention_acquisition_assessments('off')", "select novi_retention_event_assessments('off')", "select * from novi_retention_controls"])
          await assert.rejects(() => db.exec(sql), error => error.code === "42501");
        await db.exec("reset role");
      }
      await db.exec("set role service_role");
      await assert.rejects(() => enable("off", ["events"]), error => error.code === "42501");
      assert.equal((await execute("off", ["events"])).totalDeleted, 0); await db.exec("reset role");
    });
    await t.test("budgets include cascaded rows, repeat batches are safe and other stores survive", async () => {
      await db.exec(`insert into novi_catalog_items(server_id,id,kind,preferred_title,sort_title,state) values('legacy','item','movie','Test','test','active');
        insert into novi_media_sources(server_id,id,item_id,provider,provider_key,protocol,display_name,fingerprint)
        values('legacy','source','item','local','old','file','Test source','fingerprint');`);
      await enable("delivered", ["events"]);
      assert.equal((await execute("delivered", ["events"], 1)).totalDeleted, 0);
      const batch = await execute("delivered", ["events"], 2); assert.equal(batch.totalDeleted, 2); assert.equal(batch.deleted.event_receipts, 1);
      assert.equal((await execute("delivered", ["events"], 2)).totalDeleted, 0);
      await job("job-budget"); await enable("job-budget", ["jobs"]);
      assert.equal((await execute("job-budget", ["jobs"], 1)).totalDeleted, 0);
      const jobs = await execute("job-budget", ["jobs"], 2); assert.equal(jobs.deleted.jobs, 1); assert.equal(jobs.deleted.job_history, 1);
      assert.equal(await scalar("select count(*)::int as value from novi_acquisition_queue where server_id='legacy'"), 1);
      assert.equal(await scalar("select count(*)::int as value from novi_catalog_events where server_id='bridge'"), 1);
      assert.equal(await scalar("select count(*)::int as value from novi_catalog_items where server_id='legacy'"), 1);
      assert.equal(await scalar("select count(*)::int as value from novi_media_sources where server_id='legacy'"), 1);
    });
    await t.test("previews are not deletion tickets: new references and busy prepared writers are rechecked", async () => {
      await job("race"); await enable("race", ["jobs"]); assert.equal((await assessment("race", "jobs")).eligibleCount, 1);
      await activity("race", "new-reference", "job"); assert.equal((await execute("race", ["jobs"])).totalDeleted, 0);
      await enable("race", ["jobs","activity"]);
      assert.equal((await execute("race", ["activity"], 1)).deleted.activity, 1);
      await db.exec("begin; lock table novi_job_runs in row exclusive mode; prepare transaction 'retention-writer'");
      try { assert.equal((await execute("race", ["jobs"])).status, "busy"); }
      finally { await db.exec("rollback prepared 'retention-writer'"); }
      assert.equal((await execute("race", ["jobs"], 2)).totalDeleted, 2);
      await job("late-writer"); await enable("late-writer", ["jobs"]);
      await db.exec("begin"); await activity("late-writer", "late-reference", "job"); await db.exec("prepare transaction 'retention-reference'");
      try { assert.equal((await execute("late-writer", ["jobs"])).status, "busy"); }
      finally { await db.exec("commit prepared 'retention-reference'"); }
      assert.equal((await execute("late-writer", ["jobs"])).totalDeleted, 0);
    });
    await t.test("unreviewed cascades and stale isolation abort without deleting", async () => {
      await event("schema-guard"); await enable("schema-guard", ["events"]);
      await db.exec("create table unexpected_child(server_id text,event_id text,foreign key(server_id,event_id) references novi_event_outbox(server_id,id) on delete cascade)");
      await assert.rejects(() => execute("schema-guard", ["events"]), /Unreviewed retention dependency/); await db.exec("drop table unexpected_child");
      await db.exec("alter table novi_task_history add constraint unexpected_same_table_fk foreign key(server_id,task_key) references novi_job_runs(server_id,id) on delete cascade not valid");
      await assert.rejects(() => execute("schema-guard", ["events"]), /Unreviewed retention dependency/);
      await db.exec("alter table novi_task_history drop constraint unexpected_same_table_fk");
      await db.exec("begin isolation level repeatable read");
      await assert.rejects(() => execute("schema-guard", ["events"]), /read committed/); await db.exec("rollback");
      assert.equal((await assessment("schema-guard", "events")).totalCount, 1);
    });
    await t.test("SSE replay after a retired cursor returns retained hints with account filtering", async () => {
      const old = await event("cursor"); const retained = await event("cursor", { days: 1 }); await enable("cursor", ["events"]);
      await execute("cursor", ["events"], 2);
      await db.exec(`update novi_event_outbox set audience='user',audience_user_id='alice' where server_id='cursor'`);
      const replay = await scalar("select novi_client_events('cursor','alice',false,$1,100) as value", [old]);
      assert.deepEqual(replay.map(row => row.id), [retained]);
      assert.deepEqual(await scalar("select novi_client_events('cursor','bob',false,$1,100) as value", [old]), []);
      await db.exec("set role service_role; begin read only");
      const safe = await preview("cursor"); assert.equal(safe.canDelete, false); assert.equal(JSON.stringify(safe).includes("Private"), false);
      await db.exec("rollback; reset role");
    });
  } finally { await db.close(); }
});

test("R08's required consumer matches every current production event handler", () => {
  const registry = createDefaultEventRegistry({});
  for (const type of EVENT_TYPES) assert.deepEqual(registry.consumers(type).map(([name]) => name), ["activity-log.v1"], `Update retention consumer contract for ${type}`);
});

test("R10 application control defaults off and validates/redacts execution summaries", async () => {
  const keys = ["NOVI_RETENTION_EXECUTION_ENABLED", "NOVI_JOB_STORE", "NOVI_ACTIVITY_STORE", "NOVI_EVENT_STORE", "NOVI_SOURCE_STORE", "NOVI_PLAYBACK_STORE", "NOVI_CATALOG_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]])); const oldFetch = globalThis.fetch;
  let calls = 0; let broken = false; let malformed = false;
  try {
    delete process.env.NOVI_RETENTION_EXECUTION_ENABLED;
    globalThis.fetch = async () => { throw new Error("Unexpected fetch"); };
    assert.equal((await runRetentionBatch(["jobs"])).status, "disabled");
    for (const categories of [[], ["acquisitions"], ["events","events"]]) await assert.rejects(() => runRetentionBatch(categories), TypeError);
    Object.assign(process.env, { NOVI_RETENTION_EXECUTION_ENABLED: "true", SUPABASE_URL: "https://retention.test", SUPABASE_SECRET_KEY: "test-secret", NOVI_SERVER_ID: "home" });
    for (const key of keys.filter(key => key.endsWith("_STORE"))) process.env[key] = "supabase";
    globalThis.fetch = async (input, init) => {
      calls++; const request = new Request(input, init); assert.equal(request.url, "https://retention.test/rest/v1/rpc/novi_retention_execute");
      assert.deepEqual(await request.json(), { p_server_id: "home", p_categories: ["jobs"], p_limit: 2 });
      if (broken) return Response.json({ message: "private credential" }, { status: 500 });
      return Response.json({ status: "completed", totalDeleted: malformed ? 100 : 2, deleted: { jobs: 1, job_history: 1, activity: 0, events: 0, event_receipts: 0 }, ignoredSecret: "private" });
    };
    assert.equal((await runRetentionBatch(["jobs"], 2)).totalDeleted, 2);
    broken = true; await assert.rejects(() => runRetentionBatch(["jobs"], 2), error => error instanceof RetentionExecutionError && !error.message.includes("credential"));
    assert.equal(calls, 2); // No automatic retry after an ambiguous network failure.
    broken = false; malformed = true; await assert.rejects(() => runRetentionBatch(["jobs"], 2), RetentionExecutionError);
  } finally { globalThis.fetch = oldFetch; for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } }
});
