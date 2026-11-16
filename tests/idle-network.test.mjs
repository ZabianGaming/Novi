import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { createVisiblePoller } from "../app/visible-poller.ts";

const settle = () => new Promise(setImmediate);
function browserEnvironment(context) {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const previous = Object.fromEntries(["document", "window", "navigator"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const document = Object.assign(new EventTarget(), { hidden: false });
  const window = new EventTarget(), navigator = { onLine: true };
  const cleanups = [];
  for (const [key, value] of Object.entries({ document, window, navigator })) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  context.after(() => { cleanups.forEach(cleanup => cleanup()); for (const [key, descriptor] of Object.entries(previous)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { document, window, navigator, cleanup: fn => cleanups.push(fn), advance: async ms => { context.mock.timers.tick(ms); await settle(); } };
}

test("visible poller pauses hidden/offline pages, resumes immediately, and uses adaptive delays", async context => {
  const b = browserEnvironment(context); b.document.hidden = true;
  let calls = 0, active = false;
  const poller = createVisiblePoller(async () => { calls++; return active ? 5000 : 30000; });
  b.cleanup(() => poller.dispose());
  await b.advance(60000); assert.equal(calls, 0);
  b.document.hidden = false; b.document.dispatchEvent(new Event("visibilitychange")); await b.advance(0); assert.equal(calls, 1);
  await b.advance(29999); assert.equal(calls, 1); active = true;
  await b.advance(1); assert.equal(calls, 2); await b.advance(5000); assert.equal(calls, 3);
  b.document.hidden = true; b.document.dispatchEvent(new Event("visibilitychange")); await b.advance(60000); assert.equal(calls, 3);
  b.document.hidden = false; b.navigator.onLine = false; b.document.dispatchEvent(new Event("visibilitychange")); await b.advance(60000); assert.equal(calls, 3);
  b.navigator.onLine = true; b.window.dispatchEvent(new Event("online")); await b.advance(0); assert.equal(calls, 4);
  poller.dispose(); await b.advance(60000); assert.equal(calls, 4);
});

test("visible poller aborts hidden work, serializes refreshes, retries failures, and supports one-shot loads", async context => {
  const b = browserEnvironment(context); const signals = []; let finish;
  const poller = createVisiblePoller(signal => { signals.push(signal); return new Promise(resolve => { finish = resolve; }); });
  b.cleanup(() => poller.dispose());
  await b.advance(0); poller.refresh(); await b.advance(10000); assert.equal(signals.length, 1);
  b.document.hidden = true; b.document.dispatchEvent(new Event("visibilitychange")); assert.equal(signals[0].aborted, true);
  b.document.hidden = false; b.document.dispatchEvent(new Event("visibilitychange")); await b.advance(0); assert.equal(signals.length, 1);
  finish(null); await settle(); await b.advance(0); assert.equal(signals.length, 2);
  finish(null); await settle(); await b.advance(60000); assert.equal(signals.length, 2);
  poller.refresh(); await b.advance(0); assert.equal(signals.length, 3); poller.dispose(); assert.equal(signals[2].aborted, true); finish(5000); await settle();
  let attempts = 0;
  const retry = createVisiblePoller(async () => { attempts++; if (attempts === 1) throw Error("temporary outage"); return null; }, 1000);
  b.cleanup(() => retry.dispose());
  await b.advance(0); await b.advance(999); assert.equal(attempts, 1); await b.advance(1); assert.equal(attempts, 2);
  await b.advance(60000); assert.equal(attempts, 2);
});

function operationsFixture() {
  const state = [], refs = [], effects = [], callbacks = []; let si = 0, ri = 0, ei = 0, ci = 0;
  let pane = "overview", active = false; const calls = [];
  const same = (a, b) => a && a.length === b.length && a.every((value, index) => value === b[index]);
  const jsx = (type, props) => ({ type, props });
  const react = {
    useState: initial => { const i = si++; if (!(i in state)) state[i] = initial; return [state[i], value => { state[i] = typeof value === "function" ? value(state[i]) : value; }]; },
    useRef: initial => { const i = ri++; return refs[i] ??= { current: initial }; },
    useCallback: (fn, deps) => { const i = ci++; if (!same(callbacks[i]?.deps, deps)) callbacks[i] = { fn, deps }; return callbacks[i].fn; },
    useEffect: (fn, deps) => { const i = ei++; if (!same(effects[i]?.deps, deps)) { effects[i]?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; } },
  };
  const dependencies = {
    "../deployment-capabilities": { useDeploymentCapabilities: () => ({ localMaintenance: true }) },
    react, "react/jsx-runtime": { jsx, jsxs: jsx }, "./settings.module.css": { default: {} },
    "./settings-workspace": { SettingsPanel: () => null, useSettingsPane: () => pane },
    "./network-settings": {}, "./diagnostics-logs": {}, "./error-reports": {}, "../visible-poller": { createVisiblePoller },
  };
  const environment = { exports: {}, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; }, fetch: async (path, options) => {
    calls.push({ path, signal: options.signal });
    return Response.json({ tasks: [], runs: [{ state: active ? "running" : "completed" }], health: { status: "healthy", dependencies: [] }, settings: { maximumBitRate: 1234 }, backups: [] });
  } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/settings/operations-settings.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, environment);
  const render = () => { si = ri = ei = ci = 0; return environment.exports.OperationsSettings({}); };
  return { calls, render, pane: value => { pane = value; render(); }, active: value => { active = value; }, cleanup: () => effects.forEach(effect => effect.cleanup?.()) };
}

test("settings fetch only the selected pane, never open an event stream, and poll active tasks faster", async context => {
  const b = browserEnvironment(context), f = operationsFixture(); b.cleanup(() => f.cleanup());
  f.render(); await b.advance(0); assert.deepEqual(f.calls.map(call => call.path), ["/api/v1/admin/system/health"]);
  await b.advance(60000); assert.equal(f.calls.length, 1, "overview is a one-shot health check");
  f.pane("profiles"); await b.advance(0); assert.equal(f.calls.length, 1, "unrelated panes load no maintenance data");
  f.pane("tasks"); await b.advance(0); assert.equal(f.calls.at(-1).path, "/api/v1/admin/tasks");
  await b.advance(29999); assert.equal(f.calls.length, 2); f.active(true); await b.advance(1); await b.advance(5000); assert.equal(f.calls.length, 4);
  b.document.hidden = true; b.document.dispatchEvent(new Event("visibilitychange")); await b.advance(120000); assert.equal(f.calls.length, 4);
  f.pane("backups"); await b.advance(0); assert.equal(f.calls.length, 4);
  b.document.hidden = false; b.document.dispatchEvent(new Event("visibilitychange")); await b.advance(0); assert.equal(f.calls.at(-1).path, "/api/v1/admin/backups");
  f.pane("playback-transcoding"); await b.advance(0); assert.equal(f.calls.at(-1).path, "/api/v1/admin/playback/settings");
  const count = f.calls.length; f.pane("profiles"); await b.advance(0); f.pane("playback-transcoding"); await b.advance(0); assert.equal(f.calls.length, count, "preserve the loaded playback form and unsaved edits");
});

test("background sync reuses history, backs off when idle, retries pending writes, and skips TV clients", async () => {
  let action, cleanup, disposed = false, result, listeningOk = true, abortDuringSync, installed = false, registrations = 0;
  const { isTvInterface } = await import("../app/tv/interface-model.ts");
  const histories = [], history = { userId: "alice", items: [], readStartedAt: 123 };
  const dependencies = {
    "../deployment-capabilities": { useDeploymentCapabilities: () => ({ localMaintenance: true }) },
    react: { useEffect: fn => { cleanup = fn(); } },
    "./playback-history": { syncPlaybackHistory: async snapshot => histories.push(snapshot) },
    "./listening-progress": { syncListeningProgress: async () => listeningOk },
    "./offline-modules": { loadOfflineModules: async () => ({ syncOfflineProgress: async () => { abortDuringSync?.(); return result; } }) },
    "./visible-poller": { createVisiblePoller: fn => { action = fn; return { dispose: () => { disposed = true; } }; } },
    "./offline-worker-registration": { registerOfflineWorker: () => { registrations++; } },
    "./tv/interface-model": { isTvInterface },
    "./tv/webos": { isInstalledWebos: () => installed },
  };
  const environment = { exports: {}, navigator: {}, window: { location: { pathname: "/" } }, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../app/offline-bridge.tsx", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, environment);
  environment.exports.OfflineBridge();
  result = { history, synced: 0, historySynced: true, watchTimeSynced: true };
  assert.equal(await action(new AbortController().signal), 300000); assert.equal(histories[0], history);
  result = { ...result, pending: true }; assert.equal(await action(new AbortController().signal), 60000);
  result = { ...result, pending: false }; listeningOk = false; assert.equal(await action(new AbortController().signal), 60000);
  listeningOk = true; result = { ...result, historySynced: false }; assert.equal(await action(new AbortController().signal), 60000);
  const controller = new AbortController(), before = histories.length; abortDuringSync = () => controller.abort();
  await action(controller.signal); assert.equal(histories.length, before);
  cleanup(); assert.equal(disposed, true);
  assert.equal(registrations, 1);
  for (const path of ["/tv", "/tv/title/movie/42", "/login"]) {
    installed = path === "/login"; environment.window.location.pathname = path; action = undefined; cleanup = undefined;
    environment.exports.OfflineBridge();
    assert.equal(action, undefined, "TV streaming does not start the offline-download poller");
    assert.equal(cleanup, undefined); assert.equal(registrations, 1);
  }
});

test("the hosted Logs panel asks only for feeds the hosted app has", () => {
  const source = readFileSync(new URL("../app/settings/diagnostics-logs.tsx", import.meta.url), "utf8");
  assert.match(source, /const localOnlyFeeds = new Set<string>\(\["Transcodes", "Metrics"\]\);/);
  assert.match(source, /feeds\.filter\(\(\[name\]\) => !\(hosted && localOnlyFeeds\.has\(name\)\)\)/);
  assert.match(source, /failures\.length < enabled\.length/);
});
