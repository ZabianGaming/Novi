import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { CLOUD_OPERATIONAL_STORES } from "../modules/deployment/profile.ts";
import { cloudMaintenanceAuthorized, cloudMaintenanceConfiguration } from "../modules/tasks/cloud-configuration.ts";
import { runCloudMaintenance } from "../modules/tasks/cloud-maintenance.ts";
import { createCloudTaskExecutors } from "../modules/tasks/cloud-executors.ts";
import { enqueueDueTasks } from "../modules/tasks/scheduler.ts";
import { TaskWorker } from "../modules/tasks/worker.ts";
import { withCloudMaintenanceScope, withCloudTaskSignal, maintenanceFetchOptions } from "../modules/tasks/cloud-context.ts";
import * as configuration from "../modules/tasks/cloud-configuration.ts";
import { cloudTaskApiGuard } from "../modules/tasks/cloud-api.ts";
import { getRuntimeBindings } from "../modules/runtime.ts";
import { taskDefinition } from "../modules/tasks/registry.ts";
import { hydrateRuntimeConfiguration } from "../modules/settings/runtime-configuration.ts";
import * as httpProblem from "../modules/http/problem.ts";

async function environment(run) {
  const values = { ...Object.fromEntries(CLOUD_OPERATIONAL_STORES.map(key => [key, "supabase"])), NOVI_DEPLOYMENT_MODE: "cloud", NOVI_CLOUD_MAINTENANCE_ENABLED: "true", NOVI_DEPLOYMENT_ENVIRONMENT: "production", NOVI_CLOUD_MAINTENANCE_SERVER_ID: "home", NOVI_PRODUCTION_SERVER_ID: "home", NOVI_SERVER_ID: "home", NOVI_CLOUD_MAINTENANCE_TOKEN: "fixture-maintenance-token-with-32-characters", SUPABASE_URL: `https://maintenance-${crypto.randomUUID()}.example.test`, SUPABASE_SECRET_KEY: "fixture", NOVI_CONFIG_ENCRYPTION_KEY: "fixture-key", NOVI_RETENTION_EXECUTION_ENABLED: "false", NOVI_RESUME_EXPIRY_ENABLED: "false" };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  const fetcher = globalThis.fetch, bindings = globalThis.__NOVI_RUNTIME_BINDINGS__, runtime = globalThis.__NOVI_RUNTIME_CONFIGURATION__;
  Object.assign(process.env, values); globalThis.__NOVI_RUNTIME_CONFIGURATION__ = undefined;
  globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: new Proxy({}, { get() { assert.fail("Cloud maintenance accessed D1"); } }) };
  try { await run(); } finally {
    globalThis.fetch = fetcher; globalThis.__NOVI_RUNTIME_BINDINGS__ = bindings; globalThis.__NOVI_RUNTIME_CONFIGURATION__ = runtime;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}

test("maintenance requires a dedicated secret and an explicitly pinned production/preview namespace", () => environment(async () => {
  assert.equal(await cloudMaintenanceAuthorized(`Bearer ${process.env.NOVI_CLOUD_MAINTENANCE_TOKEN}`), true);
  for (const header of [null, "Bearer local-development", "Bearer wrong", "x".repeat(4200)]) assert.equal(await cloudMaintenanceAuthorized(header), false);
  assert.equal(cloudMaintenanceConfiguration().serverId, "home");
  process.env.NOVI_DEPLOYMENT_ENVIRONMENT = "preview";
  assert.throws(cloudMaintenanceConfiguration, /isolated/);
  process.env.NOVI_SERVER_ID = process.env.NOVI_CLOUD_MAINTENANCE_SERVER_ID = "preview-one";
  assert.equal(cloudMaintenanceConfiguration().serverId, "preview-one");
  process.env.NOVI_CLOUD_MAINTENANCE_SERVER_ID = "home";
  assert.throws(cloudMaintenanceConfiguration);
  process.env.NOVI_CLOUD_MAINTENANCE_ENABLED = "false";
  globalThis.fetch = () => assert.fail("Disabled preview accessed storage");
  assert.equal((await runCloudMaintenance()).reason, "disabled");
  delete process.env.NOVI_CLOUD_MAINTENANCE_TOKEN;
  await assert.rejects(cloudMaintenanceAuthorized(null));
}));

test("maintenance transport bounds requests, isolates concurrent contexts and propagates cancellation", () => environment(async () => {
  let calls = 0;
  globalThis.fetch = async (_input, init) => { calls++; init.signal.throwIfAborted(); return new Response(null); };
  const controller = new AbortController();
  await withCloudMaintenanceScope("home", controller.signal, async () => {
    assert.throws(() => maintenanceFetchOptions("preview"), /target changed/);
    const transport = maintenanceFetchOptions("home").global.fetch;
    for (let index = 0; index < 40; index++) await transport("https://maintenance.example.test");
    assert.throws(() => transport("https://maintenance.example.test"), /budget/);
  });
  assert.equal(calls, 40);
  await withCloudMaintenanceScope("preview", controller.signal, async () => {
    await maintenanceFetchOptions("preview").global.fetch("https://maintenance.example.test");
    const job = new AbortController(); job.abort();
    await withCloudTaskSignal(job.signal, async () => assert.throws(() => maintenanceFetchOptions("preview").global.fetch("https://maintenance.example.test")));
  });
  assert.equal(calls, 41, "another namespace has a separate request budget");
  assert.deepEqual(maintenanceFetchOptions("home"), {}, "foreground requests have no maintenance policy");
}));

test("cloud retention keeps its single bounded operational call and never invokes global resume expiry", () => environment(async () => {
  process.env.NOVI_RETENTION_EXECUTION_ENABLED = "true"; process.env.NOVI_RESUME_EXPIRY_ENABLED = "true";
  const operation = createCloudTaskExecutors().get("activity.prune");
  assert.ok(operation); assert.equal(taskDefinition("activity.prune").maxAttempts, 1);
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init); calls.push({ path: new URL(request.url).pathname, body: await request.json() });
    return Response.json({ status: "completed", totalDeleted: 0, deleted: { jobs: 0, job_history: 0, activity: 0, events: 0, event_receipts: 0 } });
  };
  const context = { throwIfCancelled: async () => {}, signal: new AbortController().signal };
  await operation({}, context);
  assert.equal(calls.length, 1); assert.match(calls[0].path, /novi_retention_execute$/);
  assert.equal(calls[0].body.p_server_id, "home"); assert.equal(calls[0].body.p_limit, 100);
  let failures = 0;
  globalThis.fetch = async () => { failures++; return new Response(null, { status: 503 }); };
  await assert.rejects(operation({}, context)); assert.equal(failures, 1, "an ambiguous cleanup has no inline retry");
}));

test("HTTP maintenance refuses viewer/local tokens, sanitizes outages and does no work when disabled", () => environment(async () => {
  let calls = 0, fail = false;
  const dependencies = {
    "@/modules/tasks/cloud-configuration": configuration,
    "@/modules/tasks/cloud-maintenance": { runCloudMaintenance: async () => { calls++; if (fail) throw Error("private-provider-secret"); return { queued: 0, results: [] }; } },
  };
  const context = { exports: {}, Response, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(await readFile(new URL("../app/api/v1/internal/maintenance/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  const invoke = token => context.exports.POST(new Request("https://novi.test/api/v1/internal/maintenance", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} }));
  for (const token of [null, "local-development", "viewer-session"]) assert.equal((await invoke(token)).status, 401);
  assert.equal(calls, 0);
  const token = process.env.NOVI_CLOUD_MAINTENANCE_TOKEN;
  assert.equal((await invoke(token)).status, 200); assert.equal(calls, 1);
  process.env.NOVI_CLOUD_MAINTENANCE_ENABLED = "false";
  assert.equal((await invoke(token)).status, 409); assert.equal(calls, 1);
  process.env.NOVI_CLOUD_MAINTENANCE_ENABLED = "true"; fail = true;
  const response = await invoke(token); assert.equal(response.status, 503);
  assert.match(response.headers.get("cache-control"), /no-store/); assert.doesNotMatch(await response.text(), /private-provider-secret/);
}));

test("Cloudflare scheduled entry waits for the sweep and reports failures without invoking HTTP routing", async () => {
  let executions = 0, housekeeping = 0, fail = false; const promises = [];
  const dependencies = {
    "../modules/tasks/cloud-maintenance": { runCloudMaintenance: async () => { executions++; if (fail) throw Error("Scheduled failure"); } },
    "../modules/maintenance/trigger": { runHostedMaintenance: async () => { housekeeping++; } },
    "../modules/deployment/profile": { assertCloudDeploymentIdentity() {} },
    "../modules/settings/runtime-configuration": {},
    "../modules/observability/request-lifetime": { withRequestLifetime: (_ctx, operation) => operation() },
    "vinext/server/image-optimization": {},
    "vinext/server/app-router-entry": {},
  };
  const context = { exports: {}, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(await readFile(new URL("../worker/index.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  const ctx = { waitUntil: promise => { promises.push(promise); promise.catch(() => {}); } };
  await context.exports.default.scheduled({ scheduledTime: Date.now() }, undefined, ctx);
  assert.equal(executions, 1); assert.equal(housekeeping, 1, "scheduled maintenance runs on the same trigger"); assert.equal(promises.length, 1);
  fail = true;
  await assert.rejects(context.exports.default.scheduled({ scheduledTime: Date.now() }, undefined, ctx), /Scheduled failure/);
  assert.equal(housekeeping, 2, "an operational sweep failure does not stop housekeeping");
  await assert.rejects(promises[1]);
});

test("HTTP maintenance reaches normal auth routing before its own bounded settings load", async () => {
  let bootstrap = 0, routing = 0;
  const dependencies = {
    "../modules/tasks/cloud-maintenance": {},
    "../modules/maintenance/trigger": {},
    "../modules/deployment/profile": { deploymentMode: () => "cloud", assertCloudOperationalStores() {}, assertCloudDeploymentIdentity() {} },
    "../modules/settings/runtime-configuration": { hydrateRuntimeConfiguration: () => { bootstrap++; return new Promise(() => {}); } },
    "../modules/observability/request-lifetime": { withRequestLifetime: (_ctx, operation) => operation() },
    "vinext/server/image-optimization": {},
    "vinext/server/app-router-entry": { default: { fetch: async () => { routing++; return new Response(null, { status: 401 }); } } },
  };
  const context = { exports: {}, Response, URL, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(await readFile(new URL("../worker/index.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
  const response = await context.exports.default.fetch(new Request("https://novi.test/api/v1/internal/maintenance", { method: "POST" }), undefined, {});
  assert.equal(response.status, 401); assert.equal(routing, 1); assert.equal(bootstrap, 0);
});

test("cloud task administration preserves owner authorization, filters local executors and enqueues without D1", () => environment(async () => {
  let actor = null, writes = 0;
  const dependencies = {
    "@/modules/tasks/cloud-api": { cloudTaskApiGuard },
    "@/modules/jobs/cloud-store": { cloudJobStoreEnabled: () => true, JobStorageError: class extends Error {} },
    "@/modules/accounts/roles": { isAdmin: user => user?.admin === true },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => actor },
    "@/modules/runtime": { getRuntimeBindings },
    "@/modules/tasks/default-executors": { createDefaultTaskExecutors: () => createCloudTaskExecutors() },
    "@/modules/tasks/registry": { taskDefinition },
    "@/modules/tasks/repository": { seedTaskDefinitions: async () => {}, listTaskDefinitions: async () => [taskDefinition("events.dispatch"), taskDefinition("trickplay.generate")], listTaskRuns: async () => [], enqueueTask: async database => { assert.equal(database, undefined); writes++; return { id: "queued", state: "queued" }; } },
  };
  async function compile(path) {
    const context = { exports: {}, crypto, Response, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies, name); return dependencies[name]; } };
    vm.runInNewContext(ts.transpileModule(await readFile(new URL(path, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context);
    return context.exports;
  }
  const list = await compile("../app/api/v1/admin/tasks/route.ts");
  const manual = await compile("../app/api/v1/admin/tasks/[taskKey]/runs/route.ts");
  const invoke = taskKey => manual.POST(new Request("https://novi.test", { method: "POST" }), { params: Promise.resolve({ taskKey }) });
  assert.equal((await list.GET()).status, 401); assert.equal((await invoke("events.dispatch")).status, 401);
  actor = { admin: false }; assert.equal((await invoke("events.dispatch")).status, 403); assert.equal(writes, 0);
  actor = { admin: true };
  const body = await (await list.GET()).json(); assert.deepEqual(body.tasks.map(task => task.taskKey), ["events.dispatch"]);
  assert.equal((await invoke("trickplay.generate")).status, 409); assert.equal(writes, 0);
  assert.equal((await invoke("events.dispatch")).status, 202); assert.equal(writes, 1);
  process.env.NOVI_DEPLOYMENT_ENVIRONMENT = "preview";
  assert.equal((await invoke("events.dispatch")).status, 503); assert.equal(writes, 1);
}));

async function postgres(run) {
  const db = freshPGlite(); const calls = []; let unavailable = false;
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    await db.exec("create table novi_playback_sessions(server_id text,id text,state text,last_heartbeat_at timestamptz,ended_at timestamptz,updated_at timestamptz,user_id text,device_id text,item_id text,primary key(server_id,id)); grant all on novi_playback_sessions to service_role;");
    for (const name of ["202610170002_catalog.sql", "202610170004_job_queues.sql", "202610170009_event_outbox.sql", "202610170010_activity_diagnostics.sql", "202610180014_maintenance_readiness.sql", "202610240001_cloud_maintenance.sql"]) await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8"));
    await db.exec("set role service_role");
    const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init), url = new URL(request.url);
      assert.equal(url.origin, process.env.SUPABASE_URL);
      request.signal.throwIfAborted();
      const name = url.pathname.split("/").at(-1); calls.push(name);
      if (unavailable) return Response.json({ message: "private-database-secret" }, { status: 503 });
      if (name === "novi_server_configuration") return Response.json([]);
      try {
        if (url.pathname.includes("/rpc/")) {
          const args = await request.json(); assert.equal(args.p_server_id, process.env.NOVI_SERVER_ID, name);
          const values = Object.entries(args).map(([key, value]) => ["p_keys", "p_task_keys"].includes(key) ? value : value !== null && typeof value === "object" ? JSON.stringify(value) : value);
          const named = Object.keys(args).map((key, index) => { assert.match(key, /^p_[a-z_]+$/); return `${key}=>$${index + 1}`; });
          if (name === "novi_ready_jobs") return Response.json((await db.query(`select * from public.${name}(${named})`, values)).rows);
          return Response.json(await scalar(`select public.${name}(${named}) as value`, values) ?? null);
        }
        assert.equal(name, "novi_task_definitions");
        assert.equal(url.searchParams.get("server_id"), `eq.${process.env.NOVI_SERVER_ID}`);
        return Response.json((await db.query("select * from novi_task_definitions where server_id=$1 order by name", [process.env.NOVI_SERVER_ID])).rows);
      } catch (error) { return Response.json({ message: error.message }, { status: 400 }); }
    };
    await run({ db, scalar, calls, fail: () => { unavailable = true; } });
  } finally { await db.close(); }
}

test("real cloud scheduler and worker expire bounded batches and dedupe repeats/cold instances without D1", () => environment(() => postgres(async ({ db, scalar, calls, fail }) => {
  await db.exec("insert into novi_playback_sessions select 'home','session-'||n,'playing',now()-interval '5 minutes',null,now(),null,null,null from generate_series(1,105) n; insert into novi_playback_sessions values('other','foreign','playing',now()-interval '5 minutes',null,now(),null,null,null),('home','fresh','playing',now(),null,now(),null,null,null);");
  const now = new Date();
  assert.equal(await enqueueDueTasks(undefined, now, createCloudTaskExecutors().keys()), 1);
  const cold = await import(`../modules/tasks/scheduler.ts?cloud-cold=${crypto.randomUUID()}`);
  assert.equal(await cold.enqueueDueTasks(undefined, now, createCloudTaskExecutors().keys()), 0);
  const registry = createCloudTaskExecutors();
  assert.deepEqual(registry.keys(), ["events.dispatch", "playback.expire-sessions"]);
  const workers = await Promise.all([new TaskWorker(undefined, registry, "first").runOnce(2), new TaskWorker(undefined, registry, "second").runOnce(2)]);
  assert.equal(workers.flat().filter(result => result.state === "completed").length, 1);
  assert.equal(await scalar("select count(*)::integer value from novi_playback_sessions where server_id='home' and state='expired'"), 100);
  assert.equal(await scalar("select count(*)::integer value from novi_playback_sessions where server_id='other' and state='playing'"), 1);
  assert.equal(await scalar("select count(*)::integer value from novi_task_history where server_id='home' and status='completed'"), 1);
  assert.equal(await enqueueDueTasks(undefined, now, registry.keys()), 0);
  assert.ok(calls.includes("novi_expire_cloud_playback_sessions"));
  assert.ok(!calls.some(name => /acquisition|resume_positions|backup|transcode/.test(name)));
  fail();
  await assert.rejects(new TaskWorker(undefined, registry, "offline").runOnce(2), /storage/);
}))); 

test("a bounded tick dispatches only three events and isolates preview work from production", () => environment(() => postgres(async ({ db, scalar, calls }) => {
  for (let index = 0; index < 5; index++) await db.query("select novi_enqueue_event('home',$1::jsonb)", [JSON.stringify({ id: `event-${index}`, type: "library-item-updated.v1", occurredAt: new Date().toISOString(), aggregateType: "library-item", aggregateId: "item", actorUserId: null, correlationId: "test", payload: {} })]);
  await db.exec("insert into novi_playback_sessions values('home','stale','playing',now()-interval '5 minutes',null,now(),null,null,null)");
  const before = calls.length;
  const [first, duplicate] = await Promise.all([runCloudMaintenance(), runCloudMaintenance()]);
  assert.equal(duplicate.reason, "in-flight"); assert.equal(first.results.length, 2);
  assert.equal(await scalar("select count(*)::integer value from novi_event_outbox where server_id='home' and published_at is not null"), 3);
  assert.ok(calls.length - before <= 40);
  process.env.NOVI_DEPLOYMENT_ENVIRONMENT = "preview";
  const count = calls.length;
  await assert.rejects(runCloudMaintenance(), /isolated/); assert.equal(calls.length, count);
  process.env.NOVI_SERVER_ID = process.env.NOVI_CLOUD_MAINTENANCE_SERVER_ID = "preview-one";
  globalThis.__NOVI_RUNTIME_CONFIGURATION__ = undefined;
  await runCloudMaintenance();
  assert.equal(await scalar("select count(*)::integer value from novi_event_outbox where server_id='home' and published_at is not null"), 3);
  assert.equal(await scalar("select count(*)::integer value from novi_job_runs where server_id='preview-one'"), 0);
}))); 

test("an externally started settings load cannot hold the maintenance lease after cancellation", () => environment(() => postgres(async () => {
  const transport = globalThis.fetch;
  let entered, release;
  const waiting = new Promise(resolve => { entered = resolve; });
  globalThis.fetch = (input, init) => {
    if (new URL(String(input)).pathname.endsWith("/novi_server_configuration")) {
      entered(); return new Promise(resolve => { release = () => resolve(transport(input, init)); });
    }
    return transport(input, init);
  };
  const background = hydrateRuntimeConfiguration();
  await waiting;
  const controller = new AbortController();
  const sweep = runCloudMaintenance(new Date(), controller.signal);
  assert.equal((await runCloudMaintenance()).reason, "in-flight");
  controller.abort(new Error("Fixture sweep cancelled"));
  try { await assert.rejects(sweep, /Fixture sweep cancelled/); }
  finally { release(); await background; }
  const next = await runCloudMaintenance();
  assert.ok(Array.isArray(next.results), "the aborted sweep released its in-flight guard");
}))); 

test("new migration bounds lease recovery, retains attempts/history and protects SQL entry privileges", () => environment(() => postgres(async ({ db, scalar }) => {
  await db.exec(`insert into novi_job_runs(server_id,id,task_key,idempotency_key,state,attempts,max_attempts,concurrency_group,claim_token,lease_expires_at,heartbeat_at,attempt_started_at)
    select 'home','abandoned-'||n,'events.dispatch','abandoned-'||n,'running',1,3,'group-'||n,gen_random_uuid(),now()-interval '1 minute',now()-interval '2 minutes',now()-interval '2 minutes' from generate_series(1,105) n;`);
  assert.equal(await scalar("select novi_recover_job_leases('home') value"), 100);
  assert.equal(await scalar("select count(*)::integer value from novi_job_runs where state='running'"), 5);
  assert.equal(await scalar("select count(*)::integer value from novi_task_history where status='retry'"), 100);
  assert.equal(await scalar("select novi_recover_job_leases('home') value"), 5);
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`reset role; set role ${role}`);
    await assert.rejects(db.query("select novi_expire_cloud_playback_sessions('home',now(),100)"), /permission denied/);
  }
  await db.exec("reset role; set role service_role");
  await assert.rejects(db.query("select novi_expire_cloud_playback_sessions('home',now(),101)"), /Invalid session expiry/);
}))); 
