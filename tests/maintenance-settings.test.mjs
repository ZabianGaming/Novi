import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { frequency, nextScheduledRun, resultSummary, statusView, systemStatus, windowLabel } from "../app/settings/maintenance-model.ts";

const task = (status, extra = {}) => ({ key: "a", status, nextRunAt: null, runRequested: false, ...extra });
const overview = (tasks, extra = {}) => ({ enabled: true, storage: "ready", tasks, ...extra });

test("system status reflects failures, storage and disabled deployments", () => {
  assert.equal(systemStatus(overview([task("succeeded"), task("idle"), task("skipped"), task("partial")])).label, "Healthy");
  assert.equal(systemStatus(overview([task("succeeded"), task("failed")])).label, "Needs attention");
  assert.equal(systemStatus(overview([task("interrupted")])).label, "Needs attention");
  assert.equal(systemStatus(overview([], { storage: "migration-required" })).label, "Unavailable");
  assert.equal(systemStatus(overview([task("failed")], { enabled: false })).label, "Disabled");
});

test("the next scheduled run is the earliest task, or now when one was requested", () => {
  const tasks = [task("succeeded", { nextRunAt: "2027-01-18T08:00:00.000Z" }), task("idle"), task("succeeded", { nextRunAt: "2027-01-15T08:00:00.000Z" })];
  assert.equal(nextScheduledRun(tasks), "2027-01-15T08:00:00.000Z");
  assert.equal(nextScheduledRun([...tasks, task("partial", { runRequested: true })]), "now");
  assert.equal(nextScheduledRun([task("idle")]), null);
});

test("labels and result summaries name what each task changed", () => {
  assert.equal(windowLabel({ startHour: 3, endHour: 6 }), "3–6 AM ET");
  assert.equal(windowLabel({ startHour: 23, endHour: 2 }), "11 PM–2 AM ET");
  assert.deepEqual([1, 7, 30].map(frequency), ["Daily", "Weekly", "Every 30 days"]);
  assert.equal(statusView("idle").label, "Pending");
  assert.equal(resultSummary("automatic-picks.retire-superseded", { retired: 0, torrents: 1 }), "0 automatic picks retired · 1 unused torrent");
  assert.equal(resultSummary("saved-sources.remove-orphaned", { removed: 1 }), "1 orphaned saved source removed");
  assert.equal(resultSummary("torbox.remove-unused", { removed: 2, kept: 9 }), "2 TorBox downloads removed · 9 kept");
  assert.equal(resultSummary("progress.expire-resume", { expired: 3 }), "3 resume positions cleared");
  assert.equal(resultSummary("torbox.remove-unused", { removed: 0, reason: "TorBox is not configured." }), "TorBox is not configured.");
  assert.equal(resultSummary("x", {}), null);
});

test("run history records finished runs only, keeps the latest 30 per task and starts with existing results", async () => {
  const { freshPGlite } = await import("./fixtures/pglite.mjs");
  const pg = freshPGlite();
  const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), "utf8");
  try {
    await pg.exec("do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$; do $$ begin create role service_role; exception when duplicate_object then null; end $$;");
    const base = await migration("202611170002_scheduled_maintenance");
    // Only the schedule state is needed here, not the My Content tables its cleanup functions read.
    await pg.exec("set check_function_bodies = off; create table novi_custom_content_upkeep (server_id text primary key, durations_pruned_at timestamptz);");
    await pg.exec(base);
    await pg.exec("insert into novi_maintenance_tasks (server_id, task_key, status, last_finished_at, last_result) values ('server-a', 'old.task', 'succeeded', '2026-12-01T08:00:00Z', '{\"removed\":4}'), ('server-a', 'never.run', 'idle', null, null)");
    const history = await migration("202612290001_maintenance_run_history");
    await pg.exec(history); await pg.exec(history); // idempotent
    const runs = async key => (await pg.query("select status, result, error from novi_maintenance_runs where server_id = 'server-a' and task_key = $1 order by finished_at desc", [key])).rows;
    assert.deepEqual(await runs("old.task"), [{ status: "succeeded", result: { removed: 4 }, error: null }]);
    assert.deepEqual(await runs("never.run"), []);

    // The service role is what records runs in production.
    await pg.exec("alter role service_role bypassrls; grant usage on schema public to service_role; set role service_role");
    const run = async (status, result, error = null) => {
      const token = crypto.randomUUID();
      await pg.query("select * from novi_claim_maintenance_task('server-a', 'some.task', $1, 60)", [token]);
      const { rows } = await pg.query("select novi_finish_maintenance_task('server-a', 'some.task', $1, $2, $3, $4, null, now(), $5, $6) as ok", [token, status, result, error, status === "succeeded", status !== "partial"]);
      assert.equal(rows[0].ok, true);
    };
    await run("partial", { removed: 1 });
    assert.deepEqual(await runs("some.task"), [], "a partial batch is not a finished run");
    await run("succeeded", { removed: 2 }); await run("failed", {}, "Timed out");
    assert.deepEqual(await runs("some.task"), [{ status: "failed", result: {}, error: "Timed out" }, { status: "succeeded", result: { removed: 2 }, error: null }]);
    await pg.query("select novi_request_maintenance_run('server-a', 'some.task')");
    assert.equal((await runs("some.task")).length, 2, "Run now requests are not runs");
    for (let i = 0; i < 32; i++) await run("succeeded", { removed: i });
    const kept = await runs("some.task");
    assert.equal(kept.length, 30); assert.equal(kept[0].result.removed, 31);
    assert.equal((await runs("old.task")).length, 1, "other tasks keep theirs");
  } finally { await pg.close(); }
});
