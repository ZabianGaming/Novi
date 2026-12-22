import assert from "node:assert/strict";
import test from "node:test";
import { createResumeExpiryTask, RESUME_EXPIRY_BACKLOG_CODE } from "../modules/maintenance/resume-expiry.ts";
import { expireResumePositions } from "../modules/retention/resume-expiry.ts";

const signal = new AbortController().signal;
function task(result) {
  const calls = [], reports = [];
  const instance = createResumeExpiryTask({
    expire: async (limit, given) => { calls.push({ limit, given }); if (result instanceof Error) throw result; return result; },
    report: async (report) => { reports.push(report); },
  });
  return { instance, calls, reports };
}

test("the expiry task is daily, bounded to the RPC's 100-position maximum, and listed as resume expiry", () => {
  const { instance } = task({ state: "complete", expired: 0 });
  assert.equal(instance.key, "resume-positions.expire");
  assert.equal(instance.intervalDays, 1);
  assert.equal(instance.batchLimit, 100);
  assert.match(instance.conditions, /Never is the default/);
});

test("disabled and busy batches are skipped without changing anything", async () => {
  for (const [state, reason] of [["disabled", /turned off in the database/], ["busy", /retried in the next window/]]) {
    const { instance, reports } = task({ state, expired: 0 });
    const result = await instance.run({ cursor: null, signal, limit: 100 });
    assert.equal(result.outcome, "skipped"); assert.match(result.reason, reason);
    assert.deepEqual(reports, []);
  }
});

test("a partial batch finishes quietly; a full batch flags a backlog and warns Diagnostics without draining", async () => {
  const partial = task({ state: "complete", expired: 3 });
  assert.deepEqual(await partial.instance.run({ cursor: null, signal, limit: 100 }), { outcome: "done", result: { expired: 3, backlog: false } });
  assert.deepEqual(partial.calls.map(call => call.limit), [100]);
  assert.equal(partial.calls[0].given, signal, "the batch signal reaches the RPC");
  assert.deepEqual(partial.reports, []);

  const full = task({ state: "complete", expired: 100 });
  const result = await full.instance.run({ cursor: null, signal, limit: 100 });
  assert.deepEqual(result, { outcome: "done", result: { expired: 100, backlog: true } }, "never returns more");
  assert.equal(full.calls.length, 1, "one batch a night");
  assert.equal(full.reports.length, 1);
  assert.deepEqual({ ...full.reports[0], message: undefined }, { code: RESUME_EXPIRY_BACKLOG_CODE, category: "jobs", severity: "warning", source: "server", subject: "resume-positions.expire", message: undefined });

  const capped = task({ state: "complete", expired: 0 });
  await capped.instance.run({ cursor: null, signal, limit: 500 });
  assert.deepEqual(capped.calls.map(call => call.limit), [100], "never asks the RPC for more than it allows");
});

test("a failed call throws so the runner retries it", async () => {
  const { instance } = task(new Error("Resume expiry is unavailable"));
  await assert.rejects(instance.run({ cursor: null, signal, limit: 100 }), /unavailable/);
});

test("the RPC adapter validates limits and responses and passes the abort signal", async () => {
  const seen = [];
  const client = (response) => ({ rpc(name, args) { seen.push([name, args]); return { abortSignal: (given) => { seen.push(given); return Promise.resolve(response); } }; } });
  assert.deepEqual(await expireResumePositions(client({ data: { state: "complete", expired: 4 }, error: null }), 100, signal), { state: "complete", expired: 4 });
  assert.deepEqual(seen, [["novi_expire_resume_positions", { p_limit: 100 }], signal]);
  for (const limit of [0, 101, 1.5]) await assert.rejects(expireResumePositions(client({ data: null, error: null }), limit, signal), TypeError);
  for (const data of [null, { state: "complete", expired: 101 }, { state: "busy", expired: 2 }, { state: "other", expired: 0 }, { state: "complete", expired: -1 }])
    await assert.rejects(expireResumePositions(client({ data, error: null }), 100, signal), /no successful batch/);
  await assert.rejects(expireResumePositions(client({ data: null, error: { message: "denied" } }), 100, signal), /no successful batch/);
});
