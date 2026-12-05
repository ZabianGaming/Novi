import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";
import { acquisitionRecord, assertQueueLease, cloudQueueEnabled, parkAcquisition, queueInsert, queueRecords, queueUpdate, QueueLeaseError, withQueueLease } from "../modules/acquisition/cloud-queue.ts";

test("server-owned acquisition queues, fenced leases and local inventory boundary", async (t) => {
  const keys = ["NOVI_JOB_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]])); const oldFetch = globalThis.fetch;
  Object.assign(process.env, { NOVI_JOB_STORE: "supabase", SUPABASE_URL: "https://queue.example.test", SUPABASE_SECRET_KEY: "queue-test-secret", NOVI_SERVER_ID: "queue-server" });
  const root = await mkdtemp(join(tmpdir(), "novi-queue-")); const local = createLocalD1(join(root, "local.sqlite3"));
  await ensureNoviSchema(local);
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  await pg.exec(await readFile(new URL("../supabase/migrations/202610170005_acquisition_queues.sql", import.meta.url), "utf8"));
  await pg.exec(await readFile(new URL("../supabase/migrations/202610170005_acquisition_queues.sql", import.meta.url), "utf8"));
  let offline = false;
  const allowed = new Set(["novi_queue_lease", "novi_queue_read", "novi_queue_write", "novi_queue_park"]);
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init); const url = new URL(request.url);
    assert.equal(url.origin, "https://queue.example.test"); assert.equal(request.headers.get("apikey"), "queue-test-secret");
    if (offline) return Response.json({ message: "private provider credentials" }, { status: 503 });
    const fn = url.pathname.split("/").at(-1); assert.ok(allowed.has(fn));
    const body = await request.json(); const values = []; const args = [];
    for (const [key, value] of Object.entries(body)) {
      assert.match(key, /^p_[a-z_]+$/);
      if (key === "p_states" && value !== null) {
        values.push(JSON.stringify(value)); args.push(`${key}=>array(select jsonb_array_elements_text($${values.length}::jsonb))`);
      } else { values.push(value && typeof value === "object" ? JSON.stringify(value) : value); args.push(`${key}=>$${values.length}`); }
    }
    try { const result = await pg.query(`select public.${fn}(${args.join(",")}) as result`, values); return Response.json(result.rows[0].result); }
    catch (error) { return Response.json({ message: error.message, code: error.code }, { status: 400 }); }
  };
  const now = new Date().toISOString();
  const record = { id: "movie-1", tvdb_id: 42, media_type: "movie", title: "Cloud title", query: "Cloud title", scope: "title", mode: "library", state: "searching", created_at: now, updated_at: now };
  try {
    await t.test("cloud state is authoritative and nested work shares a lease", async () => {
      await withQueueLease(async () => {
        await queueInsert(local, "acquisitions", record);
        await withQueueLease(() => queueUpdate(local, "acquisitions", record.id, { state: "preparing", torbox_job_id: "123", detail: "failed https://signed.example.test/file?token=secret" }));
        await queueInsert(local, "audiobook_acquisitions", { id: "book-1", book_id: "book", title: "Book", author: "Author", query: "Book Author audiobook", state: "preparing", created_by: "user", created_at: now, updated_at: now });
      });
      const row = await acquisitionRecord(local, record.id); assert.equal(row.state, "preparing"); assert.equal(row.attempts, 0); assert.equal(row.detail, "failed [provider URL]");
      assert.equal((await queueRecords(local, "acquisitions", { tvdb_id: 42 }, { states: ["preparing"] })).length, 1);
      assert.equal((await queueRecords(local, "acquisitions", {}, { states: ["searching"] })).length, 0);
      assert.equal((await queueRecords(local, "audiobook_acquisitions", { book_id: "book" }, { newest: true, limit: 1 }))[0].id, "book-1");
      assert.equal((await local.prepare("select count(*) as n from acquisitions").first()).n, 0);
      assert.equal((await local.prepare("select count(*) as n from audiobook_acquisitions").first()).n, 0);
      process.env.NOVI_SERVER_ID = "other-server"; assert.equal(await acquisitionRecord(local, record.id), null); process.env.NOVI_SERVER_ID = "queue-server";
    });
    await t.test("concurrent owners are excluded and deletion fences the old owner", async () => {
      const token = crypto.randomUUID();
      assert.equal((await pg.query("select novi_queue_lease('queue-server',$1,'claim') as ok", [token])).rows[0].ok, true);
      await assert.rejects(withQueueLease(async () => {}), QueueLeaseError);
      await pg.query("select novi_queue_lease('queue-server',$1,'release')", [token]);
      await assert.rejects(withQueueLease(async () => {
        await parkAcquisition(local, record.id, "Removed from the Novi library.");
        await assert.rejects(assertQueueLease(), QueueLeaseError);
        await assert.rejects(queueUpdate(local, "acquisitions", record.id, { state: "stored" }), QueueLeaseError);
      }), QueueLeaseError);
      assert.equal((await acquisitionRecord(local, record.id)).state, "failed");
      assert.equal((await acquisitionRecord(local, record.id)).torbox_job_id, null);
    });
    await t.test("expired owner cannot write after a replacement claim", async () => {
      const old = crypto.randomUUID(); const replacement = crypto.randomUUID();
      await pg.query("select novi_queue_lease('queue-server',$1,'claim')", [old]);
      await pg.exec("update novi_acquisition_queue_leases set expires_at=clock_timestamp()-interval '1 second'");
      assert.equal((await pg.query("select novi_queue_lease('queue-server',$1,'claim') as ok", [replacement])).rows[0].ok, true);
      const patch = JSON.stringify({ id: record.id, state: "stored" });
      assert.equal((await pg.query("select novi_queue_write('queue-server','acquisitions','update',$1,$2) as ok", [patch, old])).rows[0].ok, false);
      assert.equal((await pg.query("select novi_queue_lease('queue-server',$1,'release') as ok", [old])).rows[0].ok, false);
      assert.equal((await pg.query("select novi_queue_lease('queue-server',$1,'renew') as ok", [replacement])).rows[0].ok, true);
      await pg.query("select novi_queue_lease('queue-server',$1,'release')", [replacement]);
    });
    await t.test("browser roles cannot read, write, claim or park queues", async () => {
      for (const role of ["anon", "authenticated"]) {
        await pg.exec(`set role ${role}`);
        for (const sql of ["select * from novi_acquisition_queue", "select * from novi_acquisition_queue_leases", "select novi_queue_lease('queue-server','00000000-0000-0000-0000-000000000001','claim')", "select novi_queue_read('queue-server','acquisitions','{}',null,false,false,50)", "select novi_queue_write('queue-server','acquisitions','update','{}','00000000-0000-0000-0000-000000000001')", "select novi_queue_park('queue-server','movie-1','removed')"]) await assert.rejects(pg.query(sql), /permission denied/);
        await pg.exec("reset role");
      }
      await pg.exec("set role service_role");
      await assert.rejects(pg.query("update novi_acquisition_queue set record='{}'"), /permission denied/);
      assert.equal((await pg.query("select novi_queue_read('queue-server','acquisitions','{}',null,false,false,50) as rows")).rows[0].rows.length, 1);
      await pg.exec("reset role");
    });
    await t.test("unknown URL fields are rejected and cloud outages fail closed", async () => {
      await withQueueLease(async () => {
        await assert.rejects(queueUpdate(local, "acquisitions", record.id, { source_url: "https://signed.example.test" }), /storage is unavailable/);
        for (const patch of [{ state: null }, { updated_at: "invalid timestamp" }, { title: null }]) await assert.rejects(queueUpdate(local, "acquisitions", record.id, patch), /storage is unavailable/);
      });
      await assert.rejects(pg.query("select novi_queue_lease(null,null,'claim')"), /Invalid server/);
      await assert.rejects(pg.query("select novi_queue_read('queue-server','wrong','{}',null,false,false,50)"), /Invalid queue selection/);
      await assert.rejects(pg.query("select novi_queue_read('queue-server','acquisitions','{\"source_url\":\"bad\"}',null,false,false,50)"), /Invalid queue filters/);
      offline = true;
      await assert.rejects(acquisitionRecord(local, record.id), /storage is unavailable/);
      await assert.rejects(withQueueLease(async () => {}), /storage is unavailable/);
      offline = false;
    });
    await t.test("local deployment retains its existing queue behavior", async () => {
      process.env.NOVI_JOB_STORE = "local";
      await withQueueLease(() => queueInsert(local, "acquisitions", record));
      await queueUpdate(local, "acquisitions", record.id, { state: "preparing" });
      assert.equal((await acquisitionRecord(local, record.id)).state, "preparing");
      await queueUpdate(local, "acquisitions", record.id, { state: "preparing", updated_at: "2020-01-01T00:00:00.000Z" });
      assert.equal((await acquisitionRecord(local, record.id)).updated_at, "2020-01-01T00:00:00.000Z", "an explicit timestamp is kept");
      await queueUpdate(local, "acquisitions", record.id, { state: "importing" });
      assert.ok((await acquisitionRecord(local, record.id)).updated_at > "2020-01-01T00:00:00.000Z", "updates stamp updated_at by default");
      await parkAcquisition(local, record.id, "removed"); assert.equal((await acquisitionRecord(local, record.id)).state, "failed");
      process.env.NOVI_JOB_STORE = "invalid"; assert.throws(cloudQueueEnabled, /must be local or supabase/);
    });
  } finally {
    globalThis.fetch = oldFetch; for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
    local.close(); await pg.close(); await rm(root, { recursive: true, force: true });
  }
});
