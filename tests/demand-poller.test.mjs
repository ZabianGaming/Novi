import assert from "node:assert/strict";
import { test } from "node:test";
import { createDemandPoller } from "../services/demand-poller.mjs";

function clock() {
  let now = 0; let serial = 0; const pending = new Map();
  return {
    setTimer(callback, delay) { const key = ++serial; pending.set(key, { callback, at: now + delay }); return key; },
    clearTimer(key) { pending.delete(key); },
    async advance(ms) {
      now += ms;
      for (const [key, entry] of [...pending]) if (entry.at <= now) { pending.delete(key); entry.callback(); }
      await new Promise(resolve => setImmediate(resolve));
    },
    delays() { return [...pending.values()].map(entry => entry.at - now); },
  };
}

test("idle demand polling sleeps for fifteen minutes, wakes promptly and resumes active work", async () => {
  const time = clock(); let calls = 0; let active = false;
  const poller = createDemandPoller(async () => { calls++; return active ? 15_000 : 900_000; }, time);
  poller.wake(); await time.advance(0); assert.equal(calls, 1);
  await time.advance(899_000); assert.equal(calls, 1);
  assert.deepEqual(time.delays(), [1000]);
  active = true; poller.wake(); await time.advance(0); assert.equal(calls, 2);
  await time.advance(15_000); assert.equal(calls, 3);
  active = false; await time.advance(15_000); assert.equal(calls, 4);
  assert.deepEqual(time.delays(), [900_000]);
  await time.advance(900_000); assert.equal(calls, 5, "Safety sweep finds work even if a wake was missed");
  poller.stop(); await time.advance(900_000); assert.equal(calls, 5);
});

test("a wake arriving during a pass is retained without overlapping execution", async () => {
  const time = clock(); let release; let calls = 0;
  const poller = createDemandPoller(async () => { calls++; if (calls === 1) await new Promise(resolve => { release = resolve; }); return 900_000; }, time);
  poller.wake(); await time.advance(0); assert.equal(calls, 1);
  poller.wake(); poller.wake(); await time.advance(0); assert.equal(calls, 1);
  release(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(time.delays(), [0]);
  await time.advance(0); assert.equal(calls, 2);
  poller.stop();
});

test("poll errors retry conservatively and stopping during work cannot restart a timer", async () => {
  const time = clock(); let calls = 0;
  const poller = createDemandPoller(async () => { calls++; throw new Error("unavailable"); }, time);
  poller.wake(); await time.advance(0); assert.deepEqual(time.delays(), [30_000]);
  await time.advance(29_999); assert.equal(calls, 1);
  await time.advance(1); assert.equal(calls, 2); poller.stop();
  let release;
  const blocked = createDemandPoller(() => new Promise(resolve => { release = resolve; }), time);
  blocked.wake(); await time.advance(0); blocked.stop(); release(15_000);
  await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(time.delays(), []);
});
