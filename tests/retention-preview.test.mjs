import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile as readAsync } from "node:fs/promises";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { freshPGlite } from "./fixtures/pglite.mjs";
import { RETENTION_CATEGORIES, RetentionPreviewError, buildRetentionPreview, buildEligibilityPreview, previewRetention } from "../modules/retention/preview.ts";
import * as httpProblem from "../modules/http/problem.ts";

const emptyInventory = () => RETENTION_CATEGORIES.map(category => ({ category, total_count: 0, oldest_created_at: null, newest_created_at: null, invalid_created_at_count: 0 }));
const at = new Date("2026-10-18T12:00:00.000Z");
const emptyPreview = () => ({ as_of: at.toISOString(), categories: emptyInventory().map(row =>
  ["jobs", "job_history", "activity", "events", "event_receipts", "acquisitions"].includes(row.category) ? { ...row, eligible_count: 0, protected_count: 0, protection_reasons: [], oldest_eligible_at: null, newest_eligible_at: null } : row) });

test("partial eligibility contract validates counts, reasons and age ranges and keeps unimplemented categories unknown", () => {
  const report = buildEligibilityPreview(emptyPreview(), "home");
  assert.equal(report.mode, "partial_eligibility_preview"); assert.equal(report.canDelete, false);
  assert.equal(report.categories[0].eligibleCount, 0); assert.equal(report.categories[5].eligibleCount, null);
  for (const patch of [{ eligible_count: 1 }, { protected_count: -1 }, { protection_reasons: [{ code: "secret payload", count: 1 }] },
    { protection_reasons: [{ code: "retention_period", count: 0 }] }, { oldest_eligible_at: "2000-01-01" }]) {
    const value = emptyPreview(); Object.assign(value.categories[0], patch);
    assert.throws(() => buildEligibilityPreview(value, "home"), RetentionPreviewError);
  }
  const valid = emptyPreview(); Object.assign(valid.categories[0], { total_count: 2, oldest_created_at: "2000-01-01", newest_created_at: "2001-01-01",
    eligible_count: 1, protected_count: 1, protection_reasons: [{ code: "activity_reference", count: 1 }], oldest_eligible_at: "2001-01-01", newest_eligible_at: "2001-01-01" });
  assert.equal(buildEligibilityPreview(valid, "home").categories[0].eligibleAgeRange.field, "completed_at");
  for (const patch of [{ eligible_count: 0 }, { newest_eligible_at: "infinity" }, { newest_eligible_at: "2999-01-01" },
    { protection_reasons: [{ code: "activity_reference", count: 1 }, { code: "activity_reference", count: 1 }] }]) {
    const value = structuredClone(valid); Object.assign(value.categories[0], patch);
    assert.throws(() => buildEligibilityPreview(value, "home"), RetentionPreviewError);
  }
});

test("preview contract is explicit about unknown eligibility and preserves policy/cutoff distinctions", () => {
  const rows = emptyInventory();
  Object.assign(rows[0], { total_count: 2, oldest_created_at: "2000-01-01T00:00:00Z", newest_created_at: "2026-10-18T11:00:00Z", ignored_secret: "private" });
  const report = buildRetentionPreview(rows, "home", at);
  assert.equal(report.mode, "inventory_only"); assert.equal(report.canDelete, false); assert.equal(report.scope.serverId, "home");
  assert.equal(report.categories.length, 8);
  for (const entry of report.categories) {
    assert.equal(entry.eligibleCount, null); assert.equal(entry.protectedCount, entry.totalCount);
    assert.equal(entry.status, "not_evaluated");
    assert.equal(entry.protectionReasons.reduce((sum, reason) => sum + reason.count, 0), entry.totalCount);
    for (const policy of entry.policyCutoffs) assert.equal(Date.parse(policy.cutoff), at.getTime() - policy.days * 86_400_000);
  }
  assert.equal(JSON.stringify(report).includes("private"), false);
  assert.ok(report.categories.find(row => row.category === "job_history").policyCutoffs.every(policy => policy.ageAnchor === "parent_job.completed_at"));
  assert.equal(report.categories.find(row => row.category === "event_receipts").observedRange.field, "processed_at");
  assert.ok(report.categories.find(row => row.category === "playback_sessions").policyCutoffs.every(policy => policy.status === "proposed_deferred"));
  assert.equal(report.categories.find(row => row.category === "catalog_events").protectionReasons[0].code, "bridge_policy_unresolved");
  assert.equal(report.categories.find(row => row.category === "acquisitions").policyCutoffs[0].ageAnchor, "terminal_at");
});

test("malformed, truncated or ambiguous inventory fails closed instead of reporting zero candidates", () => {
  const badRows = [null, [], emptyInventory().slice(1), [...emptyInventory(), emptyInventory()[0]]];
  for (const patch of [{ category: "unknown" }, { total_count: -1 }, { total_count: 1.5 }, { total_count: Number.MAX_SAFE_INTEGER + 1 },
    { invalid_created_at_count: 1 }, { oldest_created_at: "2020-01-01" }, { total_count: 1 },
    { total_count: 1, oldest_created_at: "infinity", newest_created_at: "infinity" },
    { total_count: 1, oldest_created_at: "2026-01-01", newest_created_at: "2020-01-01" }]) {
    const rows = emptyInventory(); Object.assign(rows[0], patch); badRows.push(rows);
  }
  const duplicate = emptyInventory(); duplicate[1] = duplicate[0]; badRows.push(duplicate);
  for (const rows of badRows) assert.throws(() => buildRetentionPreview(rows, "home", at), RetentionPreviewError);
  assert.throws(() => buildRetentionPreview(emptyInventory(), "home", new Date(NaN)), RetentionPreviewError);
  const invalidTime = emptyInventory(); Object.assign(invalidTime[0], { total_count: 1, invalid_created_at_count: 1 });
  assert.equal(buildRetentionPreview(invalidTime, "home", at).categories[0].observedRange.invalidTimestampCount, 1);
});

test("hosted inventory SQL runs in read-only transactions, isolates servers and denies browser roles", async () => {
  const db = freshPGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    for (const migration of ["202610170002_catalog.sql", "202610170003_sources.sql", "202610170004_job_queues.sql", "202610170005_acquisition_queues.sql", "202610170006_playback_sessions.sql", "202610170009_event_outbox.sql", "202610170010_activity_diagnostics.sql", "202610180017_retention_inventory.sql", "202610180017_retention_inventory.sql"]) {
      await db.exec(await readAsync(new URL(`../supabase/migrations/${migration}`, import.meta.url), "utf8"));
    }
    await db.exec(`insert into novi_job_runs(server_id,id,task_key,idempotency_key,concurrency_group,max_attempts,created_at)
      values('home','one','events.dispatch','one','events',5,'2000-01-01'),('away','two','events.dispatch','two','events',5,now()),('home','infinite','events.dispatch','infinite','events',5,'infinity');
      insert into novi_acquisition_queue values('home','acquisitions','acq',jsonb_build_object('id','acq','state','stored','title','Private title','query','private query','created_at','2001-01-01T00:00:00Z','updated_at','2001-01-01T00:00:00Z'));`);
    await db.exec("set role service_role; begin read only;");
    const query = async server => (await db.query("select novi_retention_inventory($1) as report", [server])).rows[0].report;
    const home = await query("home"); const away = await query("away");
    assert.equal(home.find(row => row.category === "jobs").total_count, 2);
    assert.equal(home.find(row => row.category === "jobs").invalid_created_at_count, 1);
    assert.equal(away.find(row => row.category === "jobs").total_count, 1);
    assert.equal(home.find(row => row.category === "acquisitions").total_count, 1);
    assert.equal(away.find(row => row.category === "acquisitions").total_count, 0);
    assert.ok((await query("missing")).every(row => row.total_count === 0));
    assert.equal(JSON.stringify(home).includes("Private"), false);
    assert.equal(buildRetentionPreview(home, "home", at).categories.find(row => row.category === "jobs").protectedCount, 2);
    await db.exec("rollback; reset role;");
    assert.equal((await db.query("select count(*)::integer as n from novi_job_runs")).rows[0].n, 3);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`); await assert.rejects(() => query("home"), error => error.code === "42501"); await db.exec("reset role");
    }
  } finally { await db.close(); }
});

test("preview service only uses the configured server inventory RPC and redacts storage failures", async () => {
  const keys = ["NOVI_JOB_STORE", "NOVI_ACTIVITY_STORE", "NOVI_EVENT_STORE", "NOVI_PLAYBACK_STORE", "NOVI_SOURCE_STORE", "NOVI_CATALOG_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]])); const oldFetch = globalThis.fetch;
  for (const key of keys.filter(key => key.startsWith("NOVI_") && key.endsWith("_STORE"))) process.env[key] = "supabase";
  Object.assign(process.env, { SUPABASE_URL: "https://retention.example.test", SUPABASE_SECRET_KEY: "test-secret", NOVI_SERVER_ID: "home" });
  let broken = false; let malformed = false; let calls = 0;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init); calls++;
    assert.equal(request.url, "https://retention.example.test/rest/v1/rpc/novi_retention_preview");
    assert.equal(request.method, "POST"); assert.equal(request.headers.get("apikey"), "test-secret");
    assert.deepEqual(await request.json(), { p_server_id: "home" });
    if (broken) return Response.json({ message: "secret URL private" }, { status: 503 });
    return Response.json(malformed ? [] : emptyPreview());
  };
  try {
    assert.equal((await previewRetention()).scope.serverId, "home"); assert.equal(calls, 1);
    broken = true; await assert.rejects(previewRetention, error => error instanceof RetentionPreviewError && !error.message.includes("private"));
    broken = false; malformed = true; await assert.rejects(previewRetention, RetentionPreviewError);
    const before = calls; process.env.NOVI_JOB_STORE = "local"; await assert.rejects(previewRetention, RetentionPreviewError); assert.equal(calls, before);
  } finally { globalThis.fetch = oldFetch; for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } }
});

test("preview API authorizes before storage, rejects scope overrides, disables caching and has no mutation handler", async () => {
  let user = null; let calls = 0; let broken = false;
  const dependencies = {
    "@/modules/accounts/roles": { isAdmin: actor => ["owner", "admin"].includes(actor?.role) },
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/retention/preview": { previewRetention: async () => { calls++; if (broken) throw new Error("private credential"); return buildRetentionPreview(emptyInventory(), "home", at); } },
  };
  const context = { exports: {}, Response, URL, require(name) { if (name === "@/modules/http/problem") return httpProblem; assert.ok(name in dependencies); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/api/v1/admin/retention/preview/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  const request = query => context.exports.GET(new Request(`https://novi.test/api/v1/admin/retention/preview${query || ""}`));
  assert.equal((await request()).status, 401); user = { role: "member" }; assert.equal((await request()).status, 403); assert.equal(calls, 0);
  for (const role of ["owner", "admin"]) {
    user = { role }; const response = await request(); assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal((await response.json()).canDelete, false);
  }
  const before = calls;
  for (const query of ["?server_id=away", "?userId=other", "?asOf=2999-01-01", "?execute=true"]) assert.equal((await request(query)).status, 400);
  assert.equal(calls, before); broken = true; const response = await request(); assert.equal(response.status, 503); assert.equal((await response.text()).includes("private credential"), false);
  assert.equal(context.exports.POST, undefined); assert.equal(context.exports.DELETE, undefined);
});
