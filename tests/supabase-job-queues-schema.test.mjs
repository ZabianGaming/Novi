import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { freshPGlite } from "./fixtures/pglite.mjs";

test("Supabase job queue atomically enqueues, excludes groups, and fences every lease mutation", async (t) => {
  const db = freshPGlite();
  const sql = await readFile(new URL("../supabase/migrations/202610170004_job_queues.sql", import.meta.url), "utf8");
  const scalar = async (query, params = []) => (await db.query(query, params)).rows[0].value;
  const enqueue = (id, extra = {}, server = "home") => scalar("select public.novi_enqueue_job($1,$2::jsonb) as value", [server, JSON.stringify({ id, task_key: "probe", idempotency_key: id, max_runtime_ms: 10000, max_attempts: 2, concurrency_group: "media", ...extra })]);
  const claim = (id, server = "home", worker = "first") => scalar("select public.novi_claim_job($1,$2,$3,60000) as value", [server, id, worker]);
  const heartbeat = (id, token, progress = null, server = "home") => scalar("select public.novi_heartbeat_job($1,$2,$3,$4,null) as value", [server, id, token, progress]);
  const finish = (id, token, outcome = "completed", server = "home") => scalar("select public.novi_finish_job($1,$2,$3,$4,$5::jsonb,null,null) as value", [server, id, token, outcome, JSON.stringify({ ok: true })]);
  const cancel = (id, server = "home") => scalar("select public.novi_cancel_job($1,$2) as value", [server, id]);
  const recover = () => scalar("select public.novi_recover_job_leases('home') as value");
  const expire = (id) => db.query("update public.novi_job_runs set lease_expires_at=now()-interval '1 second',heartbeat_at=now()-interval '2 seconds' where server_id='home' and id=$1", [id]);
  const history = (id) => db.query("select * from public.novi_task_history where server_id='home' and job_run_id=$1 order by attempt", [id]);
  const role = async (name) => { await db.exec("reset role"); await db.exec(`set role ${name}`); };
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    await db.exec(sql);
    await db.exec(sql);
    await role("service_role");

    await t.test("competing enqueues retain the first payload and independent server keys", async () => {
      const attempts = await Promise.all([enqueue("same", { payload_json: { original: true } }), enqueue("duplicate-id", { idempotency_key: "same", payload_json: { replaced: true } })]);
      assert.equal(attempts.filter((entry) => entry.inserted).length, 1);
      assert.equal(attempts[0].run.id, attempts[1].run.id);
      assert.deepEqual(attempts[1].run.payload_json, { original: true });
      assert.equal((await enqueue("same", {}, "away")).inserted, true);
      await assert.rejects(enqueue("invalid id"), /check constraint/);
      await assert.rejects(enqueue("bad-attempts", { max_attempts: 0 }), /check constraint/);
      await assert.rejects(enqueue("large", { payload_json: { value: "x".repeat(262144) } }), /check constraint/);
    });

    await t.test("claim excludes same run and distinct tasks in a group but allows other servers", async () => {
      const competing = await Promise.all([claim("same"), claim("same", "home", "second")]);
      const held = competing.find(Boolean);
      assert.equal(competing.filter(Boolean).length, 1);
      assert.ok(held.claim_token);
      await enqueue("other-key", { task_key: "checksum" });
      assert.equal(await claim("other-key"), null);
      assert.ok(await claim("same", "away"));
      assert.equal(await heartbeat("same", held.claim_token, 0.8), "running");
      assert.equal(await heartbeat("same", held.claim_token, 0.2), "running");
      assert.equal(await scalar("select progress as value from public.novi_job_runs where server_id='home' and id='same'"), 0.8);
      assert.equal(await finish("same", held.claim_token), "completed");
      assert.equal(await finish("same", held.claim_token), "lease-lost");
      assert.equal((await history("same")).rows.length, 1);
      assert.equal(await claim("same"), null);
      assert.equal(await cancel("same"), false);
    });

    await t.test("recovery fences old workers, rotates tokens and writes one history per attempt", async () => {
      const old = await claim("other-key");
      await expire("other-key");
      assert.equal(await heartbeat("other-key", old.claim_token), "lease-lost");
      assert.equal(await finish("other-key", old.claim_token), "lease-lost");
      assert.equal((await history("other-key")).rows.length, 0);
      assert.equal(await recover(), 1);
      assert.equal(await recover(), 0);
      const fresh = await claim("other-key");
      assert.notEqual(fresh.claim_token, old.claim_token);
      assert.equal(fresh.attempts, 2);
      assert.equal(await heartbeat("other-key", old.claim_token), "lease-lost");
      assert.equal(await finish("other-key", old.claim_token), "lease-lost");
      assert.equal(await finish("other-key", fresh.claim_token, "failed"), "failed");
      assert.deepEqual((await history("other-key")).rows.map((row) => row.status), ["retry", "failed"]);
    });

    await t.test("running and queued cancellations persist and defeat late successful completions", async () => {
      await enqueue("cancel-running");
      const run = await claim("cancel-running");
      assert.equal(await cancel("cancel-running", "away"), false);
      assert.equal(await cancel("cancel-running"), true);
      assert.equal(await heartbeat(run.id, run.claim_token), "cancelled");
      assert.equal(await finish(run.id, run.claim_token), "cancelled");
      assert.equal((await history(run.id)).rows[0].status, "cancelled");
      await enqueue("cancel-queued");
      assert.equal(await cancel("cancel-queued"), true);
      assert.equal(await claim("cancel-queued"), null);
      assert.equal(await cancel("cancel-queued"), false);
      assert.equal((await history("cancel-queued")).rows.length, 1);
    });

    await t.test("deadlines override success and retry backoff prevents premature claim", async () => {
      await enqueue("deadline");
      const run = await claim("deadline");
      await db.query("update public.novi_job_runs set deadline_at=now()-interval '1 second' where server_id='home' and id='deadline'");
      assert.equal(await heartbeat(run.id, run.claim_token), "deadline-exceeded");
      assert.equal(await finish(run.id, run.claim_token), "retry");
      assert.equal((await history(run.id)).rows[0].error_code, "deadline-exceeded");
      assert.equal(await claim(run.id), null);
      await db.query("update public.novi_job_runs set available_at=now()-interval '1 second' where server_id='home' and id='deadline'");
      const retry = await claim(run.id);
      assert.ok(Date.parse(retry.deadline_at) > Date.now());
      assert.equal(await finish(run.id, retry.claim_token), "completed");
    });

    await t.test("finish and history roll back together when either write fails", async () => {
      await enqueue("atomic");
      const run = await claim("atomic");
      await db.exec("reset role");
      await db.exec("create function public.reject_history() returns trigger language plpgsql as $$ begin raise exception 'history unavailable'; end; $$; create trigger reject_history before insert on public.novi_task_history for each row execute function public.reject_history();");
      await role("service_role");
      await assert.rejects(finish(run.id, run.claim_token), /history unavailable/);
      assert.equal(await scalar("select state as value from public.novi_job_runs where server_id='home' and id='atomic'"), "running");
      await db.exec("reset role; drop trigger reject_history on public.novi_task_history; drop function public.reject_history();");
      await role("service_role");
      assert.equal(await finish(run.id, run.claim_token), "completed");
    });

    await t.test("definitions preserve enable preferences and constrain registered task policy", async () => {
      const definitions = JSON.stringify([{ task_key: "registered", name: "Registered", description: "Test", default_trigger_json: { everySeconds: 15 }, enabled: true, max_runtime_seconds: 30, max_attempts: 3, concurrency_group: "registered" }]);
      await db.query("select public.novi_seed_task_definitions('home',$1::jsonb)", [definitions]);
      await db.exec("update public.novi_task_definitions set enabled=false where server_id='home' and task_key='registered'");
      await db.query("select public.novi_seed_task_definitions('home',$1::jsonb)", [definitions]);
      const run = await enqueue("registered", { task_key: "registered", max_attempts: 100 });
      assert.equal(run.run.max_attempts, 3);
      assert.equal(run.run.max_runtime_ms, 30000);
      assert.equal(await claim("registered"), null);
      const ready = () => db.query("select id from public.novi_ready_jobs('home',array['registered'],4)");
      assert.equal((await ready()).rows.length, 0);
      await db.exec("update public.novi_task_definitions set enabled=true where server_id='home' and task_key='registered'");
      await enqueue("registered-next", { task_key: "registered" });
      assert.equal((await ready()).rows.length, 2);
      const held = await claim("registered");
      assert.equal((await ready()).rows.length, 0, "a busy group must not consume the ready list limit");
      assert.equal(await finish(held.id, held.claim_token), "completed");
      assert.deepEqual((await ready()).rows, [{ id: "registered-next" }]);
    });

    await t.test("browser roles cannot read queues, mutate them or call privileged RPCs", async () => {
      for (const name of ["anon", "authenticated"]) {
        await role(name);
        for (const table of ["novi_job_servers", "novi_job_runs", "novi_task_definitions", "novi_task_history"]) {
          await assert.rejects(db.query(`select * from public.${table}`), /permission denied/);
          await assert.rejects(db.query(`delete from public.${table}`), /permission denied/);
        }
        await assert.rejects(enqueue("denied"), /permission denied/);
        await assert.rejects(claim("denied"), /permission denied/);
        await assert.rejects(heartbeat("denied", crypto.randomUUID()), /permission denied/);
        await assert.rejects(finish("denied", crypto.randomUUID()), /permission denied/);
        await assert.rejects(cancel("denied"), /permission denied/);
        await assert.rejects(recover(), /permission denied/);
        await assert.rejects(db.query("select * from public.novi_ready_jobs('home',array['probe'],4)"), /permission denied/);
        await assert.rejects(db.query("select public.novi_seed_task_definitions('home','[]'::jsonb)"), /permission denied/);
      }
    });
  } finally { await db.close(); }
});
