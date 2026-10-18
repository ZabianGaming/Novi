import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";

test("wake hints are private, coalesced after commits, best effort and never disclose user data", async () => {
  const calls = []; const timers = []; let unavailable = false;
  const context = { exports: {}, process: { env: {} }, AbortSignal, Date,
    setTimeout(callback) { timers.push(callback); return { unref() {} }; },
    require() { return { getLocalLibraryConfiguration: () => ({ configured: true, url: "http://127.0.0.1:3101", token: "worker-secret" }) }; },
    async fetch(url, init) { calls.push({ url, init }); if (unavailable) throw new Error("offline"); return Response.json({ accepted: true }); },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../modules/tasks/wake.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context);
  context.exports.wakeBackgroundWork("tasks"); context.exports.wakeBackgroundWork("tasks"); context.exports.wakeBackgroundWork("tasks");
  assert.equal(calls.length, 1); assert.equal(timers.length, 1);
  timers[0](); assert.equal(calls.length, 2, "A trailing wake covers commits racing with the first check");
  assert.equal(calls[0].url, "http://127.0.0.1:3101/v1/background/wake");
  assert.equal(calls[0].init.headers.authorization, "Bearer worker-secret");
  assert.equal(calls[0].init.body, '{"kind":"tasks"}');
  unavailable = true; context.exports.wakeBackgroundWork("acquisitions");
  await new Promise(resolve => setImmediate(resolve));
  const before = context.exports.acquisitionReconciliationVersion();
  context.exports.requestAcquisitionReconciliation();
  assert.equal(context.exports.acquisitionReconciliationVersion(), before + 1);
});
