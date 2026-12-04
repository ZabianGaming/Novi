import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";
import { maintenanceReadiness, acquisitionTickReadiness, markAcquisitionReconciled } from "../modules/tasks/readiness.ts";
import { requestAcquisitionReconciliation } from "../modules/tasks/wake.ts";

test("cloud readiness is server scoped, read only, respects leases/backoff and denies browsers", async () => {
  const db = freshPGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table novi_event_outbox(server_id text,published_at timestamptz,dead_lettered_at timestamptz,next_attempt_at timestamptz,lease_until timestamptz);
      create table novi_catalog_events(server_id text,delivered_at timestamptz);
      create table novi_playback_sessions(server_id text,state text,last_heartbeat_at timestamptz);
      create table novi_acquisition_queue(server_id text,kind text,record jsonb);
      create table novi_retention_policies(server_id text,record jsonb);
      create table novi_job_runs(server_id text,state text,task_key text);
      grant select on all tables in schema public to service_role;`);
    const migration = await readFile(new URL("../supabase/migrations/202610180014_maintenance_readiness.sql", import.meta.url), "utf8");
    await db.exec(migration); await db.exec(migration);
    const demandMigration = await readFile(new URL("../supabase/migrations/202610180015_demand_driven_maintenance.sql", import.meta.url), "utf8");
    await db.exec(demandMigration); await db.exec(demandMigration);
    const monitoring = async () => (await db.query("select novi_maintenance_readiness('home',array['pending_acquisitions','sessions','jobs','event_backlog']) as r")).rows[0].r;
    const keys = ["events", "catalog", "playback", "acquisitions", "retention"];
    const ready = async () => (await db.query("select novi_maintenance_readiness('home',$1) as r", [keys])).rows[0].r;
    const empty = Object.fromEntries(keys.map(k => [k, false]));
    await db.exec("set role service_role; begin read only");
    assert.deepEqual(await ready(), empty);
    assert.deepEqual(await monitoring(), { pending_acquisitions: false, sessions: false, jobs: false, event_backlog: false });
    await db.exec("rollback; reset role");
    await db.exec(`insert into novi_event_outbox values
      ('away',null,null,now()-interval '1 second',null),
      ('home',null,null,now()-interval '1 second',now()+interval '1 hour'),
      ('home',null,null,now()+interval '1 hour',null),
      ('home',now(),null,now()-interval '1 second',null),
      ('home',null,now(),now()-interval '1 second',null);
      insert into novi_playback_sessions values('home','playing',now()),('home','stopped',now()-interval '1 day');
      insert into novi_acquisition_queue values('home','acquisitions','{"mode":"watch","state":"preparing"}'),
       ('home','acquisitions',jsonb_build_object('mode','library','state','preparing','next_attempt_at',now()+interval '1 hour')),
       ('home','audiobook_acquisitions','{"state":"stored"}');
      insert into novi_catalog_events values('away',null),('home',now());
      insert into novi_retention_policies values('home','{"keep":false}'),('away','{"keep":true}');
      set role service_role;`);
    assert.deepEqual(await ready(), empty);
    assert.deepEqual(await monitoring(), { pending_acquisitions: true, sessions: true, jobs: false, event_backlog: true }, "Deferred work and live playback keep monitoring active");
    await db.exec("reset role; insert into novi_job_runs values('away','retry','events.dispatch'),('home','queued','unimplemented.task'); set role service_role;");
    assert.equal((await monitoring()).jobs, false, "Other servers and unimplemented tasks do not keep this worker awake");
    await db.exec("reset role; insert into novi_job_runs values('home','retry','events.dispatch'); set role service_role;");
    assert.equal((await monitoring()).jobs, true);
    await db.exec(`reset role;
      update novi_event_outbox set lease_until=now()-interval '1 second' where lease_until is not null;
      insert into novi_catalog_events values('home',null);
      insert into novi_playback_sessions values('home','paused',now()-interval '2 minutes');
      insert into novi_acquisition_queue values('home','audiobook_acquisitions','{"state":"failed","detail":"EXDEV: retry"}');
      insert into novi_retention_policies values('home','{"keep":true}'); set role service_role;`);
    assert.deepEqual(await ready(), Object.fromEntries(keys.map(k => [k, true])));
    await db.exec(`reset role; delete from novi_acquisition_queue;
      insert into novi_acquisition_queue values('home','acquisitions','{"mode":"library","state":"searching"}'); set role service_role;`);
    assert.equal((await ready()).acquisitions, true);
    await assert.rejects(db.query("select novi_maintenance_readiness('home',array['unknown'])"), /Invalid readiness key/);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(ready, /permission denied/);
    }
  } finally { await db.close(); }
});

test("local readiness skips idle jobs and preserves events, transcodes and reconciliation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "novi-readiness-"));
  const database = createLocalD1(join(directory, "db.sqlite"));
  try {
    await ensureNoviSchema(database);
    const now = new Date();
    const keys = new Set(["events.dispatch", "playback.expire-sessions", "playback.reconcile-transcodes"]);
    assert.ok([...(await maintenanceReadiness(database, keys, now)).values()].every(value => value === false));
    assert.equal((await acquisitionTickReadiness(database)).needed, false);
    await database.prepare(`INSERT INTO event_outbox (id,event_type,event_version,aggregate_type,aggregate_id,audience,correlation_id,payload_json,created_at,next_attempt_at) VALUES ('ready','library-item-updated.v1',1,'library-item','one','system','check','{}',?,?)`).bind(now.toISOString(), now.toISOString()).run();
    assert.equal((await maintenanceReadiness(database, keys, now)).get("events.dispatch"), true);
    markAcquisitionReconciled(database);
    assert.equal((await acquisitionTickReadiness(database)).reconcileDue, false);
    assert.equal((await acquisitionTickReadiness(database, now.getTime() + 12 * 60 * 60_000 + 1000)).reconcileDue, true);
    const version = (await acquisitionTickReadiness(database)).reconciliationVersion;
    requestAcquisitionReconciliation(); markAcquisitionReconciled(database, version);
    assert.equal((await acquisitionTickReadiness(database)).reconcileDue, true, "A policy change racing with reconciliation is not acknowledged prematurely");
  } finally { database.close(); await rm(directory, { recursive: true, force: true }); }
});
