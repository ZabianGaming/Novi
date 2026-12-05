import assert from "node:assert/strict";
import test from "node:test";
import { StartupRecovery } from "../app/watch/startup-recovery.ts";

test("metadata and play events without decoded progress cannot reset reconnect limits", () => {
  const recovery = new StartupRecovery();
  for (const expected of [1000, 2000, 4000, 8000, 8000]) {
    recovery.beginAttempt();
    recovery.observe(0, false, false); recovery.observe(0, true, false);
    assert.equal(recovery.nextDelay(), expected);
  }
  assert.equal(recovery.nextDelay(), null); assert.equal(recovery.terminal, true);
  for (let position = 0; position < 5; position++) recovery.observe(position, true, false);
  assert.equal(recovery.nextDelay(), null, "late media events cannot clear a terminal failure");
});

test("seeking is not successful playback; real advancing playback resets reconnect budget", () => {
  const recovery = new StartupRecovery(); recovery.nextDelay(); recovery.nextDelay();
  recovery.observe(0, true, false); recovery.observe(100, true, true);
  recovery.observe(200, true, false);
  assert.equal(recovery.attempts, 2);
  for (const position of [201, 201, 202, 203]) recovery.observe(position, true, false);
  assert.equal(recovery.attempts, 0);
  recovery.fail(); assert.equal(recovery.nextDelay(), null);
});


