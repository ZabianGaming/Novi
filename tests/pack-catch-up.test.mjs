import assert from "node:assert/strict";
import test from "node:test";
import { createPackCatchUpTask } from "../modules/maintenance/pack-catch-up.ts";

const ACCOUNT = "a".repeat(64);
const signal = new AbortController().signal;
const profile = { preset: "balanced", gbPerHour: 1 };

test("the catch-up skips without TorBox and never claims anything", async () => {
  const task = createPackCatchUpTask({ account: async () => null, claim: async () => { throw new Error("must not run"); }, start: async () => true });
  const result = await task.run({ cursor: null, signal, limit: 10 });
  assert.equal(result.outcome, "skipped"); assert.match(result.reason, /TorBox/);
});

test("the catch-up restarts each due season once, in one bounded batch a night", async () => {
  const claims = [], starts = [];
  const task = createPackCatchUpTask({
    account: async () => ACCOUNT,
    claim: async (account, limit) => { claims.push([account, limit]); return [{ tvdb_id: 7, season: 1, profile }, { tvdb_id: 8, season: 2, profile }]; },
    start: async (request) => { starts.push(request); return request.tvdbId === 7; },
  });
  assert.equal(task.key, "packs.catch-up");
  assert.equal(task.intervalDays, 1);
  const result = await task.run({ cursor: null, signal, limit: task.batchLimit });
  assert.deepEqual(result, { outcome: "done", result: { started: 1, skipped: 1 } }, "an already-running season counts as skipped");
  assert.deepEqual(claims, [[ACCOUNT, 10]]);
  assert.deepEqual(starts, [{ account: ACCOUNT, tvdbId: 7, season: 1, profile }, { account: ACCOUNT, tvdbId: 8, season: 2, profile }]);
});
