import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAttemptAt, selectRunnable } from "../modules/acquisition/queue.ts";

const now = Date.parse("2026-08-24T12:00:00.000Z");

test("backoff grows through one, five, and fifteen minutes", () => {
  assert.equal(nextAttemptAt(1, now), new Date(now + 60_000).toISOString());
  assert.equal(nextAttemptAt(2, now), new Date(now + 300_000).toISOString());
  assert.equal(nextAttemptAt(3, now), new Date(now + 900_000).toISOString());
});

test("a fourth failure parks the acquisition instead of retrying forever", () => {
  assert.equal(nextAttemptAt(4, now), null);
  assert.equal(nextAttemptAt(9, now), null);
});

test("the concurrency limit caps how many acquisitions run at once", () => {
  const rows = [
    { id: "a", state: "importing", next_attempt_at: null },
    { id: "b", state: "importing", next_attempt_at: null },
    { id: "c", state: "preparing", next_attempt_at: null },
  ];
  assert.deepEqual(selectRunnable(rows, 2, now).map((row) => row.id), ["a", "b"]);
});

test("spare capacity is given to waiting acquisitions", () => {
  const rows = [
    { id: "a", state: "importing", next_attempt_at: null },
    { id: "b", state: "preparing", next_attempt_at: null },
    { id: "c", state: "searching", next_attempt_at: null },
  ];
  assert.deepEqual(selectRunnable(rows, 3, now).map((row) => row.id), ["a", "b", "c"]);
});

test("an acquisition inside its backoff window is skipped", () => {
  const rows = [
    { id: "a", state: "preparing", next_attempt_at: new Date(now + 60_000).toISOString() },
    { id: "b", state: "preparing", next_attempt_at: new Date(now - 1_000).toISOString() },
  ];
  assert.deepEqual(selectRunnable(rows, 5, now).map((row) => row.id), ["b"]);
});

test("a parked acquisition is never selected", () => {
  const rows = [{ id: "a", state: "failed", next_attempt_at: null }];
  assert.deepEqual(selectRunnable(rows, 5, now), []);
});
