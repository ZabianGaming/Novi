import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { freshPGlite } from "./fixtures/pglite.mjs";
import {
  normalizeErrorReport, reportError, setErrorReportStoreForTests, summarizeErrorReports, supabaseErrorReports,
} from "../modules/observability/error-reports.ts";
import { reportFailure } from "../modules/observability/report-failure.ts";
import { withRequestLifetime } from "../modules/observability/request-lifetime.ts";
import {
  flushClientErrors, ignoredClientError, installClientErrorReporting, reportClientError, resetClientErrorsForTests,
} from "../app/client-errors.ts";
import * as httpProblem from "../modules/http/problem.ts";

const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");

async function database() {
  const pg = freshPGlite();
  await pg.exec("create role anon; create role authenticated; create role service_role bypassrls;");
  // novi_sanitize_activity comes from the activity migration.
  await pg.exec(await migration("202610170010_activity_diagnostics.sql"));
  const sql = await migration("202611160001_error_reports.sql");
  await pg.exec(sql); await pg.exec(sql);
  return { pg, sql };
}
const report = (pg, record, prune = false, server = "home") =>
  pg.query("select public.novi_report_error($1, $2::jsonb, $3) as result", [server, JSON.stringify(record), prune]).then(result => result.rows[0].result);
const base = { severity: "warning", source: "server", category: "torbox", code: "torbox.rate_limited", message: "TorBox rate-limited Novi." };

test("error reports migration groups repeats, limits app reports, redacts and prunes only on request", async () => {
  const { pg, sql } = await database();
  try {
    assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table (?!public\.novi_error_report)|drop |create or replace function (?!public\.novi_(?:report_error|list_error_reports|error_report_summary)))/i, "touches nothing else");
    assert.equal(await report(pg, base), "stored");
    assert.equal(await report(pg, { ...base, severity: "error", message: "Latest message" }), "stored");
    assert.equal(await report(pg, { ...base, subject: "torrents/mylist" }), "stored");
    assert.equal(await report(pg, base, false, "preview"), "stored", "preview keeps its own reports");
    const rows = (await pg.query("select occurrences, severity, message, subject from public.novi_error_reports where server_id = 'home' order by subject nulls first")).rows;
    assert.deepEqual(rows, [
      { occurrences: 2, severity: "error", message: "Latest message", subject: null },
      { occurrences: 1, severity: "warning", message: "TorBox rate-limited Novi.", subject: "torrents/mylist" },
    ], "repeats in the same hour share one row; an error outranks a warning");

    await report(pg, { ...base, code: "tv.crash", source: "tv", category: "tv", deviceId: "device_a", userId: "u1", detail: { streamUrl: "https://secret", status: 500 } });
    const [stored] = (await pg.query("select detail from public.novi_error_reports where code = 'tv.crash'")).rows;
    assert.deepEqual(stored.detail, { streamUrl: "[redacted]", status: 500 });
    for (let index = 1; index < 50; index++) await report(pg, { ...base, code: "tv.crash", source: "tv", category: "tv", deviceId: "device_a", userId: "u1", subject: `s${index % 3}` });
    assert.equal(await report(pg, { ...base, code: "tv.crash", source: "tv", category: "tv", deviceId: "device_a", userId: "u1" }), "limited", "50 app reports per device per hour");
    assert.equal(await report(pg, { ...base, code: "tv.crash", source: "tv", category: "tv", deviceId: "device_b", userId: "u1" }), "stored", "another device has its own budget");
    assert.equal(await report(pg, base), "stored", "server reports are never limited");

    await assert.rejects(report(pg, { ...base, code: "Bad Code" }), /check/i);
    await assert.rejects(report(pg, { ...base, source: "browser" }), /check/i);
    await assert.rejects(report(pg, { ...base, severity: "info" }), /check/i);

    const listed = JSON.parse(JSON.stringify((await pg.query("select public.novi_list_error_reports('home', '{\"code\":\"tv.crash\",\"limit\":2}'::jsonb) as value")).rows[0].value));
    assert.equal(listed.length, 2);
    assert.ok(listed.every(row => row.code === "tv.crash"));
    const summary = (await pg.query("select public.novi_error_report_summary('home', 14) as value")).rows[0].value;
    const crash = summary.find(row => row.code === "tv.crash");
    assert.equal(crash.occurrences, 51);
    assert.equal(crash.reporters, 2);
    assert.equal(Object.values(crash.days).reduce((a, b) => a + b, 0), 51);
    assert.equal(summary.find(row => row.code === "torbox.rate_limited").severity, "error");

    await pg.query("update public.novi_error_reports set last_seen_at = now() - interval '91 days', first_seen_at = now() - interval '91 days' where server_id in ('home', 'preview') and subject = 'torrents/mylist' or server_id = 'preview'");
    await report(pg, { ...base, code: "jobs.example", category: "jobs" });
    assert.equal(Number((await pg.query("select count(*) as n from public.novi_error_reports where last_seen_at < now() - interval '90 days'")).rows[0].n), 2, "no pruning unless asked (preview)");
    await report(pg, { ...base, code: "jobs.example", category: "jobs" }, true);
    const left = (await pg.query("select server_id from public.novi_error_reports where last_seen_at < now() - interval '90 days'")).rows;
    assert.deepEqual(left, [{ server_id: "preview" }], "production prunes only its own old reports");
    await pg.query("update public.novi_error_reports set last_seen_at = now() - interval '91 days' where code = 'jobs.example'");
    await report(pg, { ...base, code: "jobs.other", category: "jobs" }, true);
    assert.equal(Number((await pg.query("select count(*) as n from public.novi_error_reports where code = 'jobs.example'")).rows[0].n), 1, "pruning runs at most daily");
  } finally { await pg.close(); }
});

test("error reports are validated, trimmed and redacted before they are stored", () => {
  assert.equal(normalizeErrorReport({ ...base, code: "TorBox!" }), null);
  assert.equal(normalizeErrorReport({ ...base, category: "" }), null);
  assert.equal(normalizeErrorReport({ ...base, severity: "info" }), null);
  const clean = normalizeErrorReport({ ...base, message: "  two\n\nlines ", subject: "x".repeat(300), detail: { token: "abc", nested: { magnet: "m", ok: 1 } } });
  assert.equal(clean.message, "two lines");
  assert.equal(clean.subject.length, 200);
  assert.equal(clean.source, "server");
  assert.deepEqual(clean.detail, { token: "[redacted]", nested: { magnet: "[redacted]", ok: 1 } });
  assert.deepEqual(normalizeErrorReport({ ...base, detail: { big: "x".repeat(5000) } }).detail, { truncated: true });
});

test("reportError never throws, times out, and writes a repeat at most every 10 seconds", async () => {
  const written = [];
  setErrorReportStoreForTests({ async report(record) { written.push(record); return "stored"; }, list: async () => [], summary: async () => [] });
  try {
    assert.equal(await reportError({ ...base, subject: "a" }, { now: 1_000 }), true);
    assert.equal(await reportError({ ...base, subject: "a" }, { now: 5_000 }), false, "throttled");
    assert.equal(await reportError({ ...base, subject: "b" }, { now: 5_000 }), true);
    assert.equal(await reportError({ ...base, subject: "a" }, { now: 12_000 }), true);
    assert.equal(await reportError({ ...base, code: "Not valid" }), false);
    assert.equal(written.length, 3);
    setErrorReportStoreForTests({ report: () => Promise.reject(new Error("down")), list: async () => [], summary: async () => [] });
    assert.equal(await reportError({ ...base, subject: "c" }), false);
    setErrorReportStoreForTests({ report: () => new Promise(() => {}), list: async () => [], summary: async () => [] });
    assert.equal(await reportError({ ...base, subject: "d" }, { timeoutMs: 20 }), false, "a hung store cannot hold up a response");
    setErrorReportStoreForTests(null);
    assert.equal(await reportError({ ...base, subject: "e" }), false, "no store configured");
    await reportFailure({ ...base, code: "Bad Code" });
  } finally { setErrorReportStoreForTests(undefined); }
});

test("the Supabase store calls the RPCs with this server and maps rows", async () => {
  const calls = [];
  const client = { rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === "novi_report_error") return { data: "limited", error: null };
    if (name === "novi_list_error_reports") return { data: [{ id: "a".repeat(32), severity: "error", source: "tv", category: "tv", code: "tv.crash", message: "Boom", subject: "home", user_id: "u", device_id: "d", request_id: null, detail: null, occurrences: 3, first_seen_at: "2026-11-16T10:00:00Z", last_seen_at: "2026-11-16T10:30:00Z" }], error: null };
    return { data: [{ code: "tv.crash", category: "tv", severity: "error", occurrences: 3, subjects: 1, reporters: 1, first_seen_at: "x", last_seen_at: "y", message: "Boom", days: null }], error: null };
  } };
  const store = supabaseErrorReports({ client, serverId: "home", prune: true });
  assert.equal(await store.report({ ...base, source: "tv", code: "tv.crash", category: "tv" }), "limited");
  assert.equal(calls[0].args.p_server_id, "home");
  assert.equal(calls[0].args.p_prune, true);
  assert.equal((await store.list({ limit: 9999 }))[0].deviceId, "d");
  assert.equal(calls[1].args.p_filters.limit, 500);
  assert.deepEqual((await store.summary(7))[0].days, {});
  await assert.rejects(store.report({ ...base, code: "Nope" }), TypeError);
  const failing = supabaseErrorReports({ client: { rpc: async () => ({ data: null, error: { code: "42P01" } }) }, serverId: "home" });
  await assert.rejects(failing.list(), error => error.code === "42P01");
});

test("local summaries group activity-backed reports per code and day", () => {
  const now = Date.parse("2026-11-16T12:00:00Z");
  const reports = [
    { id: "1", severity: "warning", source: "server", category: "torbox", code: "torbox.rate_limited", message: "old", subject: "a", userId: null, deviceId: null, requestId: null, detail: null, occurrences: 2, firstSeenAt: "2026-11-15T09:00:00Z", lastSeenAt: "2026-11-15T09:00:00Z" },
    { id: "2", severity: "error", source: "server", category: "torbox", code: "torbox.rate_limited", message: "new", subject: "b", userId: "u", deviceId: null, requestId: null, detail: null, occurrences: 1, firstSeenAt: "2026-11-16T09:00:00Z", lastSeenAt: "2026-11-16T09:00:00Z" },
    { id: "3", severity: "error", source: "tv", category: "tv", code: "tv.crash", message: "too old", subject: null, userId: null, deviceId: null, requestId: null, detail: null, occurrences: 1, firstSeenAt: "2026-10-01T09:00:00Z", lastSeenAt: "2026-10-01T09:00:00Z" },
  ];
  assert.deepEqual(summarizeErrorReports(reports, 14, now), [{
    code: "torbox.rate_limited", category: "torbox", severity: "error", occurrences: 3, subjects: 2, reporters: 1,
    firstSeenAt: "2026-11-15T09:00:00Z", lastSeenAt: "2026-11-16T09:00:00Z", message: "new", days: { "2026-11-15": 2, "2026-11-16": 1 },
  }]);
});

test("app error reports need a sign-in, their own code prefix and at most 10 per request", async () => {
  const stored = [];
  let user = { id: "user-1" };
  const dependencies = {
    "@/modules/accounts/supabase-server": { getNoviUser: async () => user },
    "@/modules/observability/error-reports": { normalizeErrorReport, errorReportStore: () => ({ report: async record => { stored.push(record); return stored.length > 2 ? "limited" : "stored"; } }) },
    "@/modules/runtime": { getRuntimeBindings: () => ({}) },
    "@/modules/http/problem": httpProblem,
  };
  const context = { exports: {}, Response, URL, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(await readFile(new URL("../app/api/v1/diagnostics/errors/route.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context);
  const post = body => context.exports.POST(new Request("https://novi.test/api/v1/diagnostics/errors", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  const crash = { code: "tv.crash", category: "tv", severity: "error", message: "Boom", subject: "home", detail: { authorization: "x" } };
  const response = await post({ source: "tv", deviceId: "device_abc", reports: [crash, crash, crash] });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { stored: 2, limited: 1 });
  assert.deepEqual(stored[0], { code: "tv.crash", category: "tv", severity: "error", source: "tv", message: "Boom", subject: "home", userId: "user-1", deviceId: "device_abc", requestId: null, detail: { authorization: "[redacted]" } });
  assert.equal((await post({ source: "tv", reports: [{ ...crash, code: "torbox.auth_rejected" }] })).status, 400, "apps cannot pose as the server");
  assert.equal((await post({ source: "web", reports: [crash] })).status, 400, "the web app cannot send TV codes");
  assert.equal((await post({ source: "tv", reports: Array(11).fill(crash) })).status, 400);
  assert.equal((await post({ source: "tv", reports: [{ ...crash, severity: "info" }] })).status, 400);
  user = null;
  assert.equal((await post({ source: "tv", reports: [crash] })).status, 401);
});

test("web error reports skip noise, survive a crash in the outbox and send once signed in", async () => {
  const saved = new Map(), sent = [];
  let status = 401;
  const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const send = async (path, init) => { sent.push({ path, body: JSON.parse(init.body) }); return new Response(null, { status }); };
  resetClientErrorsForTests({ storage, send, deviceId: () => "device_" + "a".repeat(32) });
  assert.equal(ignoredClientError("ResizeObserver loop completed with undelivered notifications."), true);
  assert.equal(ignoredClientError("Cannot read properties of undefined"), false);
  reportClientError({ code: "web.crash", category: "web", severity: "error", message: "Script error." });
  reportClientError({ code: "tv.crash", category: "web", severity: "error", message: "Wrong prefix" });
  assert.equal(saved.get("novi.error-outbox.v1"), undefined, "noise and foreign codes are dropped");
  reportClientError({ code: "web.crash", category: "web", severity: "error", message: "Boom", subject: "/title/movie/1" });
  reportClientError({ code: "web.crash", category: "web", severity: "error", message: "Boom again", subject: "/title/movie/1" });
  await flushClientErrors();
  assert.equal(JSON.parse(saved.get("novi.error-outbox.v1")).length, 1, "a repeat on the same page is sent once; signed out keeps it queued");
  assert.equal(sent.at(-1).body.source, "web");
  assert.equal(sent.at(-1).body.deviceId, "device_" + "a".repeat(32));

  // Next visit, signed in: the queued crash goes out.
  resetClientErrorsForTests({ storage, send, deviceId: () => null });
  status = 200;
  const listeners = {};
  const remove = installClientErrorReporting({ addEventListener: (name, fn) => { listeners[name] = fn; }, removeEventListener: name => { delete listeners[name]; } }, () => "/watch");
  await flushClientErrors();
  assert.equal(JSON.parse(saved.get("novi.error-outbox.v1")).length, 0);
  assert.equal(sent.at(-1).body.reports[0].message, "Boom");
  listeners.error({ message: "Loading chunk 12 failed.", error: new Error("Loading chunk 12 failed.") });
  listeners.unhandledrejection({ reason: Object.assign(new Error("aborted"), { name: "AbortError" }) });
  await flushClientErrors();
  assert.deepEqual(sent.at(-1).body.reports.map(entry => entry.code), ["web.chunk_load_failed"], "aborts are not errors");
  for (let index = 0; index < 12; index++) reportClientError({ code: "web.crash", category: "web", severity: "error", message: "x", subject: String(index) });
  await flushClientErrors();
  const numbered = sent.flatMap(entry => entry.body.reports).filter(entry => entry.code === "web.crash" && /^\d+$/.test(entry.subject));
  assert.equal(numbered.length, 9, "at most 10 per page (the chunk error used one)");
  assert.equal(new Set(numbered.map(entry => entry.subject)).size, 9, "each sent once");
  remove();
  assert.deepEqual(listeners, {});
  resetClientErrorsForTests();
});

test("the TV queues its error reports, limits them per launch and sends them once signed in", async () => {
  const source = (await readFile(new URL("../installer/webos/standalone/launcher.js", import.meta.url), "utf8")).split(String.fromCharCode(13)).join("");
  const start = source.indexOf("  var errorOutboxKey");
  const body = source.slice(start, source.indexOf("  window.addEventListener(\"error\"", start));
  const saved = new Map(), sent = [];
  let fail = null;
  const context = {
    session: null, view: "home", JSON, Array, String,
    localStorage: { getItem: key => saved.get(key) ?? (key === "novi.tv.playback-device" ? "device_" + "b".repeat(32) : null), setItem: (key, value) => saved.set(key, value) },
    playerRequest: (op, payload) => { sent.push({ op, payload }); return fail ? Promise.reject(fail) : Promise.resolve({ stored: payload.reports.length }); },
  };
  vm.runInNewContext(body + "\nthis.report = reportTvError; this.flush = flushTvErrors; this.setSession = function (value) { session = value; };", context);
  context.report("playback_error", "playback", "error", "Could not play", "series:1:s1:e2", { mediaError: 4 });
  context.report("playback_error", "playback", "error", "Could not play", "series:1:s1:e2", null);
  assert.equal(sent.length, 0, "signed out: queued, not sent");
  assert.equal(JSON.parse(saved.get("novi.tv.error-outbox.v1")).length, 1, "one per code and subject");
  context.setSession("token");
  fail = Object.assign(new Error("offline"), { status: 503 });
  context.flush();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.parse(saved.get("novi.tv.error-outbox.v1")).length, 1, "kept when the server is unavailable");
  fail = null;
  context.flush();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.at(-1).op, "errors");
  assert.equal(sent.at(-1).payload.source, "tv");
  assert.equal(sent.at(-1).payload.deviceId, "device_" + "b".repeat(32));
  assert.equal(sent.at(-1).payload.reports[0].code, "tv.playback_error");
  assert.equal(JSON.parse(saved.get("novi.tv.error-outbox.v1")).length, 0);
  for (let index = 0; index < 15; index++) context.report("crash", "tv", "error", "Boom", String(index), null);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(sent.flatMap(entry => entry.payload.reports).length <= 10, "at most 10 per launch");
  assert.match(source, /createNoviPlayer\(playerRequest[\s\S]*?\}, reportTvError\) : null;/, "the player reports through the same outbox");
});

test("the user limit migration caps app reports per user however the device ID changes, and day counts follow the category", async () => {
  const { pg } = await database();
  try {
    const sql = await migration("202611230001_error_report_user_limit.sql");
    assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(alter table|drop |create table|create or replace function (?!public\.novi_(?:report_error|error_report_summary)\())/i, "touches nothing else");
    await pg.exec(sql); await pg.exec(sql);
    const app = (deviceId, userId = "u1") => report(pg, { ...base, code: "web.crash", source: "web", category: "web", deviceId, userId });
    for (let index = 0; index < 50; index++) assert.equal(await app("device_a"), "stored");
    assert.equal(await app("device_a"), "limited", "the per-device cap stays");
    for (let index = 0; index < 150; index++) assert.equal(await app(`rotated_${index}`), "stored");
    assert.equal(await app("rotated_new"), "limited", "200 app reports per user per hour, whatever the device ID");
    assert.equal(await app("rotated_new", "u2"), "stored", "another user has their own budget");
    assert.equal(await report(pg, base), "stored", "server reports are never limited");

    await report(pg, { ...base, code: "shared.code", category: "one", subject: "a" });
    await report(pg, { ...base, code: "shared.code", category: "two", subject: "b" });
    await report(pg, { ...base, code: "shared.code", category: "two", subject: "x" });
    const summary = (await pg.query("select public.novi_error_report_summary('home', 14) as value")).rows[0].value.filter(row => row.code === "shared.code");
    const total = row => Object.values(row.days).reduce((a, b) => a + b, 0);
    assert.deepEqual(summary.map(row => [row.category, row.occurrences, total(row)]).sort(), [["one", 1, 1], ["two", 2, 2]]);
  } finally { await pg.close(); }
});

test("links in error messages and subjects lose their query strings and fragments", () => {
  const clean = normalizeErrorReport({ ...base, message: "Failed https://cdn.example/art.jpg?sig=abc&exp=1 and wss://x.test/a#token=1 then http://plain.test/ok.", subject: "https://torbox.example/dl/1?ticket=t" });
  assert.equal(clean.message, "Failed https://cdn.example/art.jpg?… and wss://x.test/a?… then http://plain.test/ok.");
  assert.equal(clean.subject, "https://torbox.example/dl/1?…");
  assert.equal(normalizeErrorReport({ ...base, message: "No link here?" }).message, "No link here?");
});

test("the web outbox removes only the reports it sent, even when another tab flushes at once, and sends up to 20 per visit", async () => {
  const saved = new Map(), sent = [];
  const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  const outbox = () => JSON.parse(saved.get("novi.error-outbox.v1") || "[]");
  let duringSend = null;
  const send = async (path, init) => { const body = JSON.parse(init.body); sent.push(body); if (duringSend) { const run = duringSend; duringSend = null; run(); } return new Response(null, { status: 200 }); };
  resetClientErrorsForTests({ storage, send: async () => new Response(null, { status: 401 }), deviceId: () => null });
  for (let index = 0; index < 10; index++) reportClientError({ code: "web.crash", category: "web", severity: "error", message: "x", subject: `a${index}` });
  await flushClientErrors();
  assert.equal(outbox().length, 10);
  assert.ok(outbox().every(entry => typeof entry.id === "string"));
  // Old entry from before ids existed, plus ten more queued in another tab.
  saved.set("novi.error-outbox.v1", JSON.stringify([{ code: "web.legacy", category: "web", severity: "error", message: "old", subject: null }, ...outbox()]));
  resetClientErrorsForTests({ storage, send: async () => new Response(null, { status: 401 }), deviceId: () => null });
  for (let index = 0; index < 9; index++) reportClientError({ code: "web.crash", category: "web", severity: "error", message: "y", subject: `b${index}` });
  await flushClientErrors();
  assert.equal(outbox().length, 20);

  resetClientErrorsForTests({ storage, send, deviceId: () => null });
  // While the first request is in flight, another tab queues a new report.
  duringSend = () => saved.set("novi.error-outbox.v1", JSON.stringify([...outbox(), { id: "other-tab", code: "web.crash", category: "web", severity: "error", message: "new", subject: "c" }].slice(-20)));
  await flushClientErrors();
  assert.equal(sent.length, 2, "two batches in one visit");
  assert.ok(sent.every(body => body.reports.length <= 10 && body.reports.every(report => !("id" in report))), "ids stay local");
  assert.equal(sent[0].reports[0].code, "web.legacy");
  assert.deepEqual(outbox().map(entry => entry.id), ["other-tab"], "the other tab's unsent report is kept, not removed by count");
  assert.equal(new Set(sent.flatMap(body => body.reports).map(report => report.subject)).size, 20, "no report sent twice");
  resetClientErrorsForTests();
});

test("in a Worker request a failure report is written in the background instead of delaying the response", async () => {
  let release;
  const written = [];
  setErrorReportStoreForTests({ report: record => new Promise(resolve => { release = () => { written.push(record); resolve("stored"); }; }), list: async () => [], summary: async () => [] });
  try {
    const pending = [];
    await withRequestLifetime({ waitUntil: promise => pending.push(promise) }, () => reportFailure({ ...base, subject: "background" }));
    assert.equal(pending.length, 1, "handed to waitUntil");
    assert.equal(written.length, 0, "the caller did not wait for the write");
    await new Promise(resolve => setTimeout(resolve, 10));
    release();
    await pending[0];
    assert.equal(written.length, 1, "the report is still written");
    let waited = false;
    setErrorReportStoreForTests({ report: async () => { await new Promise(resolve => setTimeout(resolve, 10)); waited = true; return "stored"; }, list: async () => [], summary: async () => [] });
    await reportFailure({ ...base, subject: "local" });
    assert.equal(waited, true, "without a Worker request the bounded await stays");
  } finally { setErrorReportStoreForTests(undefined); }
});

test("the hosted store reuses one Supabase client per configuration", async () => {
  const source = await readFile(new URL("../modules/observability/error-reports.ts", import.meta.url), "utf8");
  assert.match(source, /if \(sharedClient\?\.key !== key\) sharedClient = \{ key, client: createClient\(/);
  const worker = await readFile(new URL("../worker/index.ts", import.meta.url), "utf8");
  assert.match(worker, /withRequestLifetime\(ctx, \(\) => handler\.fetch\(request, env as Env, ctx\)\)/);
});
