import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { inMaintenanceWindow, isMaintenanceDue, nextDueAfterSuccess, nextMaintenanceRun, nextWindowStart, retryAt, windowStartOn } from "../modules/maintenance/schedule.ts";
import { runDueMaintenance } from "../modules/maintenance/runner.ts";
import { createMyContentCleanupTask } from "../modules/maintenance/my-content-cleanup.ts";
import { scheduledMaintenanceAvailability } from "../modules/maintenance/config.ts";
import { MAINTENANCE_TASKS } from "../modules/maintenance/tasks.ts";
import { MaintenanceStorageError } from "../modules/maintenance/store.ts";
import { nextContinuationPending } from "../modules/maintenance/trigger.ts";
import { createSupersededPicksTask } from "../modules/maintenance/superseded-picks.ts";
import { createOrphanedSavedSourcesTask } from "../modules/maintenance/orphaned-saved-sources.ts";
import { DEFAULT_TASKS } from "../modules/tasks/registry.ts";

const at = (iso) => new Date(iso);

test("the window is 3–6 AM New York time and follows daylight saving time", () => {
  // EST (UTC-5) in January, EDT (UTC-4) in July.
  assert.equal(inMaintenanceWindow(at("2026-01-15T08:00:00Z")), true, "3:00 EST");
  assert.equal(inMaintenanceWindow(at("2026-01-15T07:59:00Z")), false, "2:59 EST");
  assert.equal(inMaintenanceWindow(at("2026-01-15T10:59:00Z")), true, "5:59 EST");
  assert.equal(inMaintenanceWindow(at("2026-01-15T11:00:00Z")), false, "6:00 EST");
  assert.equal(inMaintenanceWindow(at("2026-07-15T07:00:00Z")), true, "3:00 EDT");
  assert.equal(inMaintenanceWindow(at("2026-07-15T10:00:00Z")), false, "6:00 EDT");
  assert.equal(windowStartOn(at("2026-01-15T20:00:00Z")).toISOString(), "2026-01-15T08:00:00.000Z");
  assert.equal(windowStartOn(at("2026-07-15T20:00:00Z")).toISOString(), "2026-07-15T07:00:00.000Z");
  // Transition days: spring forward (Mar 8 2026) and fall back (Nov 1 2026).
  assert.equal(windowStartOn(at("2026-03-08T15:00:00Z")).toISOString(), "2026-03-08T07:00:00.000Z");
  assert.equal(windowStartOn(at("2026-11-01T15:00:00Z")).toISOString(), "2026-11-01T08:00:00.000Z");
  // Before today's window → today; inside → this window; after → tomorrow.
  assert.equal(nextWindowStart(at("2026-01-15T06:00:00Z")).toISOString(), "2026-01-15T08:00:00.000Z");
  assert.equal(nextWindowStart(at("2026-01-15T09:00:00Z")).toISOString(), "2026-01-15T08:00:00.000Z");
  assert.equal(nextWindowStart(at("2026-01-15T12:00:00Z")).toISOString(), "2026-01-16T08:00:00.000Z");
  assert.equal(nextWindowStart(at("2026-03-07T12:00:00Z")).toISOString(), "2026-03-08T07:00:00.000Z", "across spring forward");
});

test("a task is due at the window on the day its interval ends; missed windows catch up, Run now bypasses", () => {
  const due = nextDueAfterSuccess(at("2026-01-01T15:30:00Z"), 30);
  assert.equal(due.toISOString(), "2026-01-31T08:00:00.000Z");
  const state = { nextDueAt: due.toISOString(), runRequestedAt: null, cursor: null };
  assert.equal(isMaintenanceDue(state, at("2026-01-30T09:00:00Z")), false, "not yet due");
  assert.equal(isMaintenanceDue(state, at("2026-01-31T09:00:00Z")), true, "due in the window");
  assert.equal(isMaintenanceDue(state, at("2026-01-31T15:00:00Z")), false, "outside the window it waits");
  assert.equal(isMaintenanceDue(state, at("2026-02-04T08:30:00Z")), true, "a missed window catches up in the next one");
  assert.equal(isMaintenanceDue({ ...state, runRequestedAt: "2026-01-10T15:00:00Z" }, at("2026-01-10T15:00:00Z")), true, "Run now ignores schedule and window");
  assert.equal(isMaintenanceDue(null, at("2026-01-10T09:00:00Z")), true, "never run: due in the next window");
  assert.equal(isMaintenanceDue(null, at("2026-01-10T15:00:00Z")), false);
  assert.equal(nextMaintenanceRun(state, at("2026-02-04T15:00:00Z")).toISOString(), "2026-02-05T08:00:00.000Z");
  // Failures retry within hours, never a full interval.
  assert.equal(retryAt(at("2026-01-31T08:00:00Z"), 1).toISOString(), "2026-01-31T08:15:00.000Z");
  assert.equal(retryAt(at("2026-01-31T08:00:00Z"), 9).toISOString(), "2026-01-31T10:00:00.000Z");
});

/** In-memory store with the same lease/fencing rules as the SQL functions. */
function memoryStore(rows = {}) {
  const calls = [];
  const now = () => Date.now();
  const blank = (taskKey) => ({ taskKey, status: "idle", lastStartedAt: null, lastFinishedAt: null, lastSuccessAt: null, nextDueAt: null, consecutiveFailures: 0, lastResult: null, lastError: null, cursor: null, runRequestedAt: null, leaseExpiresAt: null, leaseToken: null });
  return {
    rows, calls,
    async list() { calls.push("list"); return new Map(Object.values(rows).map(row => [row.taskKey, { ...row }])); },
    async seed(key, last, next) { calls.push(["seed", key, last?.toISOString() ?? null]); rows[key] ??= { ...blank(key), status: last ? "succeeded" : "idle", lastSuccessAt: last?.toISOString() ?? null, nextDueAt: next?.toISOString() ?? null }; },
    async claim(key, token, seconds) {
      rows[key] ??= blank(key);
      const row = rows[key];
      if (row.leaseToken && Date.parse(row.leaseExpiresAt) > now()) return null;
      Object.assign(row, { leaseToken: token, leaseExpiresAt: new Date(now() + seconds * 1000).toISOString(), status: "running" });
      return { ...row };
    },
    async finish(key, token, outcome) {
      const row = rows[key];
      if (row?.leaseToken !== token) return false;
      calls.push(["finish", outcome.status]);
      Object.assign(row, { status: outcome.status, lastResult: outcome.result, lastError: outcome.error, cursor: outcome.cursor ?? null, nextDueAt: outcome.nextDueAt.toISOString(),
        lastSuccessAt: outcome.succeeded ? new Date(now()).toISOString() : row.lastSuccessAt,
        consecutiveFailures: outcome.status === "failed" ? row.consecutiveFailures + 1 : outcome.status === "skipped" ? row.consecutiveFailures : 0,
        runRequestedAt: outcome.runComplete ? null : row.runRequestedAt, leaseToken: null, leaseExpiresAt: null });
      return true;
    },
    async requestRun(key) { rows[key] ??= blank(key); rows[key].runRequestedAt ??= new Date(now()).toISOString(); },
  };
}

function cleanupSources({ listing = ["1:0", "2:0"], batches = [{ durations: 2, progress: 1, names: 0, more: false }], previous = null } = {}) {
  const calls = { listing: 0, remove: [] };
  return {
    calls,
    async listing() { calls.listing += 1; if (listing instanceof Error) throw listing; return listing; },
    async removeMissing(keep, limit) { calls.remove.push({ keep, limit }); const next = batches.shift(); if (next instanceof Error) throw next; return next ?? { durations: 0, progress: 0, names: 0, more: false }; },
    async previousSuccess() { return previous; },
  };
}

const IN_WINDOW = at("2026-01-31T08:30:00Z"), AFTERNOON = at("2026-01-31T18:00:00Z");

test("the My Content cleanup keeps its previous 30-day schedule instead of rerunning on deployment", async () => {
  const store = memoryStore();
  const sources = cleanupSources({ previous: at("2026-01-20T16:00:00Z") });
  const outcomes = await runDueMaintenance({ store, tasks: [createMyContentCleanupTask(sources)], now: () => IN_WINDOW });
  assert.deepEqual(outcomes, [{ taskKey: "my-content.cleanup", ran: false, reason: "not-due" }]);
  assert.equal(store.rows["my-content.cleanup"].nextDueAt, "2026-02-19T08:00:00.000Z");
  assert.equal(sources.calls.listing, 0, "TorBox is not listed until due");
});

test("a due cleanup runs in the window, records its result and schedules the next run 30 days out", async () => {
  const store = memoryStore();
  const sources = cleanupSources();
  const task = createMyContentCleanupTask(sources);
  assert.equal((await runDueMaintenance({ store, tasks: [task], now: () => AFTERNOON }))[0].ran, false, "first run waits for the window");
  const [outcome] = await runDueMaintenance({ store, tasks: [task], now: () => IN_WINDOW });
  assert.equal(outcome.status, "succeeded");
  assert.deepEqual(sources.calls.remove, [{ keep: ["1:0", "2:0"], limit: 500 }]);
  const row = store.rows["my-content.cleanup"];
  assert.equal(row.nextDueAt, "2026-03-02T08:00:00.000Z");
  assert.deepEqual(row.lastResult, { durations: 2, progress: 1, names: 0, batches: 1, listed: 2 });
  assert.equal((await runDueMaintenance({ store, tasks: [task], now: () => at("2026-02-01T08:30:00Z") }))[0].ran, false, "not again the next day");
});

test("a listing missing a saved download's files is skipped without removing anything", async () => {
  const store = memoryStore();
  const sources = cleanupSources({ listing: { skip: "TorBox listed an AirLock download without its files." } });
  const [outcome] = await runDueMaintenance({ store, tasks: [createMyContentCleanupTask(sources)], now: () => IN_WINDOW });
  assert.equal(outcome.status, "skipped");
  assert.equal(sources.calls.remove.length, 0);
  assert.match(store.rows["my-content.cleanup"].lastResult.reason, /without its files/);
});

test("never on an empty or failed listing: nothing is removed and it is retried soon", async () => {
  for (const listing of [[], new Error("TorBox returned an incomplete listing.")]) {
    const store = memoryStore();
    const sources = cleanupSources({ listing });
    const [outcome] = await runDueMaintenance({ store, tasks: [createMyContentCleanupTask(sources)], now: () => IN_WINDOW });
    assert.equal(sources.calls.remove.length, 0, "no deletion without a complete listing");
    const row = store.rows["my-content.cleanup"];
    assert.equal(row.lastSuccessAt, null);
    if (listing instanceof Error) {
      assert.equal(outcome.status, "failed"); assert.match(row.lastError, /incomplete listing/); assert.equal(row.consecutiveFailures, 1);
      assert.equal(row.nextDueAt, "2026-01-31T08:45:00.000Z", "retried within the window, not next month");
    } else {
      assert.equal(outcome.status, "skipped"); assert.match(row.lastResult.reason, /empty listing/);
      assert.equal(row.nextDueAt, "2026-02-01T08:00:00.000Z", "looked at again in the next window");
    }
  }
});

test("large cleanups continue in later batches and a failed batch resumes without losing progress", async () => {
  const store = memoryStore();
  const sources = cleanupSources({ batches: [{ durations: 500, progress: 3, names: 0, more: true }, new Error("Supabase timed out."), { durations: 40, progress: 0, names: 2, more: false }] });
  const task = createMyContentCleanupTask(sources);
  assert.equal((await runDueMaintenance({ store, tasks: [task], now: () => IN_WINDOW }))[0].status, "partial");
  assert.deepEqual(store.rows["my-content.cleanup"].cursor, { durations: 500, progress: 3, names: 0, batches: 1 });
  assert.equal((await runDueMaintenance({ store, tasks: [task], now: () => IN_WINDOW }))[0].status, "failed");
  assert.deepEqual(store.rows["my-content.cleanup"].cursor, { durations: 500, progress: 3, names: 0, batches: 1 }, "progress kept across a failure");
  const [done] = await runDueMaintenance({ store, tasks: [task], now: () => at("2026-01-31T09:00:00Z") });
  assert.equal(done.status, "succeeded");
  assert.deepEqual(done.result, { durations: 540, progress: 3, names: 2, batches: 2, listed: 2 });
  assert.equal(store.rows["my-content.cleanup"].cursor, null);
  assert.equal(sources.calls.listing, 3, "each batch rechecks the current listing");
});

test("several batches may run in one invocation when allowed", async () => {
  const store = memoryStore();
  const sources = cleanupSources({ batches: [{ durations: 500, progress: 0, names: 0, more: true }, { durations: 1, progress: 0, names: 0, more: false }] });
  const [outcome] = await runDueMaintenance({ store, tasks: [createMyContentCleanupTask(sources)], now: () => IN_WINDOW, maxBatches: 5 });
  assert.equal(outcome.status, "succeeded"); assert.equal(outcome.batches, 2);
});

test("overlapping runs of the same task are refused by the lease", async () => {
  const store = memoryStore();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const sources = cleanupSources();
  sources.listing = async () => { await gate; return ["1:0"]; };
  const task = createMyContentCleanupTask(sources);
  const first = runDueMaintenance({ store, tasks: [task], now: () => IN_WINDOW });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(await runDueMaintenance({ store, tasks: [task], now: () => IN_WINDOW }), [{ taskKey: "my-content.cleanup", ran: false, reason: "busy" }]);
  release();
  assert.equal((await first)[0].status, "succeeded");
});

test("Run now bypasses the window and the schedule, and continues its batches outside the window", async () => {
  const store = memoryStore();
  const sources = cleanupSources({ previous: at("2026-01-20T16:00:00Z"), batches: [{ durations: 500, progress: 0, names: 0, more: true }, { durations: 3, progress: 0, names: 0, more: false }] });
  const task = createMyContentCleanupTask(sources);
  assert.equal((await runDueMaintenance({ store, tasks: [task], force: task.key, now: () => AFTERNOON }))[0].status, "partial");
  assert.ok(store.rows[task.key].runRequestedAt, "the request stays until the run completes");
  assert.equal((await runDueMaintenance({ store, tasks: [task], now: () => AFTERNOON }))[0].status, "succeeded", "a later tick continues it outside the window");
  assert.equal(store.rows[task.key].runRequestedAt, null);
  await assert.rejects(runDueMaintenance({ store, tasks: [task], force: "unknown" }), /Unknown maintenance task/);
});

test("scheduled maintenance runs only on production and local servers with Supabase, never the shared preview", () => {
  const production = { NOVI_DEPLOYMENT_MODE: "cloud", NOVI_DEPLOYMENT_ENVIRONMENT: "production", NOVI_SERVER_ID: "home", NOVI_PRODUCTION_SERVER_ID: "home", NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: "false", NOVI_SCHEDULED_MAINTENANCE_ENABLED: "true" };
  assert.equal(scheduledMaintenanceAvailability(production).enabled, true);
  assert.equal(scheduledMaintenanceAvailability({ ...production, NOVI_SCHEDULED_MAINTENANCE_ENABLED: "false" }).enabled, false);
  assert.equal(scheduledMaintenanceAvailability({ ...production, NOVI_SERVER_ID: "other" }).enabled, false);
  const preview = { ...production, NOVI_DEPLOYMENT_ENVIRONMENT: "preview", NOVI_SERVER_ID: "preview", NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: "true" };
  assert.equal(scheduledMaintenanceAvailability(preview).enabled, false);
  assert.match(scheduledMaintenanceAvailability(preview).reason, /preview/i);
  const local = { SUPABASE_URL: "https://local.example.test", SUPABASE_SECRET_KEY: "secret", NOVI_SERVER_ID: "home" };
  assert.equal(scheduledMaintenanceAvailability(local).enabled, true);
  assert.equal(scheduledMaintenanceAvailability({ ...local, NOVI_SCHEDULED_MAINTENANCE_ENABLED: "false" }).enabled, false);
  assert.equal(scheduledMaintenanceAvailability({}).enabled, false);
});

test("the local trigger is a task in the existing framework; each task is registered once", () => {
  const trigger = DEFAULT_TASKS.find(task => task.taskKey === "maintenance.run-due");
  assert.deepEqual(trigger.defaultTrigger, { everySeconds: 900 });
  assert.deepEqual(MAINTENANCE_TASKS.map(task => [task.key, task.intervalDays]), [["my-content.cleanup", 30], ["automatic-picks.retire-superseded", 30], ["saved-sources.remove-orphaned", 30], ["torbox.remove-unused", 7]]);
});

test("the migration's bounded cleanup keeps the old rules, scopes by server, and its lease fences finishes", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  for (const name of ["202611140001_custom_collections", "202611140003_custom_video_durations", "202611150001_custom_watch_progress", "202611150002_custom_videos"]) {
    await pg.exec(await readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8"));
  }
  const sql = await readFile(new URL("../supabase/migrations/202611170002_scheduled_maintenance.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_maintenance_tasks)|drop |create or replace function public\.novi_prune_custom_video_durations)/i, "additive only; the old cleanup is untouched");
  await pg.exec(sql); await pg.exec(sql);

  for (let index = 1; index <= 5; index++) await pg.query("insert into public.novi_custom_video_durations (server_id, video_key, duration_seconds) values ('home', $1, 60), ('preview', $1, 60)", [`${index}:0`]);
  await pg.query("insert into public.novi_custom_watch_progress (server_id, user_id, video_key, position_seconds, duration_seconds) values ('home', 'u1', '4:0', 5, 60), ('home', 'u2', '1:0', 5, 60)");
  await pg.query("insert into public.novi_custom_videos (server_id, video_key, file_name) values ('home', '4:0', 'a.mp4'), ('home', '5:0', 'b.mp4')");
  await pg.query("insert into public.novi_custom_collections (server_id, name, position, items) values ('home', 'Keep', 0, $1::jsonb)", [JSON.stringify([{ kind: "web", id: 5, fileId: 0 }])]);
  const maintain = async (keep, limit) => (await pg.query("select public.novi_maintain_custom_videos('home', $1::text[], $2) as r", [keep, limit])).rows[0].r;

  assert.deepEqual(await maintain([], 10), { skipped: true }, "never on an empty listing");
  assert.deepEqual(await maintain(["1:0"], 2), { durations: 2, progress: 1, names: 1, more: true });
  assert.equal((await pg.query("select count(*)::int as n from public.novi_custom_content_upkeep")).rows[0].n, 0, "not stamped until complete");
  assert.deepEqual(await maintain(["1:0"], 2), { durations: 2, progress: 0, names: 0, more: true });
  assert.deepEqual(await maintain(["1:0"], 2), { durations: 0, progress: 0, names: 0, more: false });
  assert.deepEqual(await maintain(["1:0"], 2), { durations: 0, progress: 0, names: 0, more: false }, "repeating is harmless");
  assert.deepEqual((await pg.query("select video_key from public.novi_custom_video_durations where server_id = 'home'")).rows, [{ video_key: "1:0" }]);
  assert.equal((await pg.query("select count(*)::int as n from public.novi_custom_video_durations where server_id = 'preview'")).rows[0].n, 5, "other servers untouched");
  assert.deepEqual((await pg.query("select video_key from public.novi_custom_videos where server_id = 'home'")).rows, [{ video_key: "5:0" }], "a collection still lists 5:0");
  assert.equal((await pg.query("select public.novi_prune_custom_video_durations('home', array['1:0']) as r")).rows[0].r, -1, "the page-load cleanup now waits 30 days");
  assert.ok((await pg.query("select public.novi_custom_content_last_pruned('home') as t")).rows[0].t);

  const claim = (token) => pg.query("select * from public.novi_claim_maintenance_task('home', 'my-content.cleanup', $1::uuid, 60)", [token]);
  const first = "00000000-0000-4000-8000-000000000001", second = "00000000-0000-4000-8000-000000000002";
  assert.equal((await claim(first)).rows.length, 1);
  assert.equal((await claim(second)).rows.length, 0, "no overlapping runs");
  const finish = (token, status) => pg.query("select public.novi_finish_maintenance_task('home', 'my-content.cleanup', $1::uuid, $2, '{}'::jsonb, null, null, now() + interval '30 days', $3, true) as ok", [token, status, status === "succeeded"]);
  assert.equal((await finish(second, "succeeded")).rows[0].ok, false, "a non-holder cannot record an outcome");
  assert.equal((await finish(first, "failed")).rows[0].ok, true);
  const row = (await pg.query("select status, consecutive_failures, last_success_at, lease_token from public.novi_maintenance_tasks where task_key = 'my-content.cleanup'")).rows[0];
  assert.deepEqual({ ...row, last_success_at: row.last_success_at }, { status: "failed", consecutive_failures: 1, last_success_at: null, lease_token: null });
  await pg.query("select public.novi_seed_maintenance_task('home', 'my-content.cleanup', now(), now())");
  assert.equal((await pg.query("select status from public.novi_maintenance_tasks where task_key = 'my-content.cleanup'")).rows[0].status, "failed", "seeding never overwrites state");
  const grants = await pg.query("select grantee from information_schema.role_table_grants where table_name = 'novi_maintenance_tasks' and grantee in ('anon','authenticated')");
  assert.equal(grants.rows.length, 0);
  await pg.close();
});

test("one task's storage failure is recorded and the sweep still runs the others", async () => {
  const store = memoryStore();
  const claim = store.claim;
  store.claim = async (key, ...rest) => { if (key === "first") throw new MaintenanceStorageError(true); return claim(key, ...rest); };
  const task = createMyContentCleanupTask(cleanupSources());
  const outcomes = await runDueMaintenance({ store, tasks: [{ ...task, key: "first" }, { ...task, key: "second" }], now: () => IN_WINDOW });
  assert.deepEqual(outcomes.map(({ taskKey, ran, reason, code, status }) => ({ taskKey, ran, reason, code, status })), [
    { taskKey: "first", ran: false, reason: "storage", code: "maintenance_migration_required", status: undefined },
    { taskKey: "second", ran: true, reason: undefined, code: undefined, status: "succeeded" },
  ]);
  assert.match(outcomes[0].error, /needs migration/);
  const failing = memoryStore();
  failing.list = async () => { throw new MaintenanceStorageError(); };
  await assert.rejects(runDueMaintenance({ store: failing, tasks: [task], now: () => IN_WINDOW }), MaintenanceStorageError, "an unreadable schedule is still fatal");
  const aborted = AbortSignal.abort();
  await assert.rejects(runDueMaintenance({ store: memoryStore(), tasks: [task], now: () => IN_WINDOW, signal: aborted }), /abort/i);
});

test("a Run now that finishes never cancels a sweep's unfinished task", () => {
  const partial = [{ taskKey: "a", ran: true, status: "partial", batches: 1, result: {} }];
  const finished = [{ taskKey: "a", ran: true, status: "succeeded", batches: 1, result: {} }];
  assert.equal(nextContinuationPending(false, partial, false), true);
  assert.equal(nextContinuationPending(false, partial, true), true, "a partial Run now continues too");
  assert.equal(nextContinuationPending(true, finished, true), true, "a finished Run now keeps the sweep's flag");
  assert.equal(nextContinuationPending(false, finished, true), false);
  assert.equal(nextContinuationPending(true, finished, false), false, "only a sweep clears it");
});

test("each batch's database call gets the batch deadline signal", async () => {
  const ACCOUNT = "a".repeat(64);
  const seen = [];
  const controller = new AbortController();
  const tasks = [
    createSupersededPicksTask({ account: async () => ACCOUNT, retire: async (account, limit, signal) => { seen.push(signal); return { retired: 0 }; } }),
    createOrphanedSavedSourcesTask({ account: async () => ACCOUNT, prune: async (account, limit, signal) => { seen.push(signal); return { removed: 0 }; } }),
    createMyContentCleanupTask({ ...cleanupSources(), removeMissing: async (keep, limit, signal) => { seen.push(signal); return { durations: 0 }; } }),
  ];
  await runDueMaintenance({ store: memoryStore(), tasks, now: () => IN_WINDOW, signal: controller.signal });
  assert.equal(seen.length, 3);
  assert.ok(seen.every(signal => signal instanceof AbortSignal && !signal.aborted));
  controller.abort();
  assert.ok(seen.every(signal => signal.aborted), "the outer abort reaches each call");
  for (const name of ["superseded-picks", "orphaned-saved-sources", "my-content-cleanup"]) {
    const source = await readFile(new URL(`../modules/maintenance/${name}.ts`, import.meta.url), "utf8");
    assert.match(source, /client\.rpc\("novi_(?:retire|prune|maintain)_[a-z_]+", \{[^}]*\}\)\.abortSignal\(signal\)/, name);
  }
});
