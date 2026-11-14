import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function load(file, context, dependencies = {}) {
  const exports = {};
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2018 } }).outputText, { ...context, exports, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return exports;
}

function legacy() {
  class LegacySignal extends EventTarget {
    aborted = false;
    listeners = new Set();
    addEventListener(name, listener, options) { if (name === "abort") this.listeners.add(listener); super.addEventListener(name, listener, options); }
    removeEventListener(name, listener) { this.listeners.delete(listener); super.removeEventListener(name, listener); }
  }
  class LegacyController {
    signal = new LegacySignal();
    abort() { if (!this.signal.aborted) { this.signal.aborted = true; this.signal.dispatchEvent(new Event("abort")); } }
  }
  class LegacyResponse extends Response {}
  Object.defineProperty(LegacyResponse, "json", { value: undefined, configurable: true });
  const timers = new Map(); let nextTimer = 0;
  const context = { AbortSignal: LegacySignal, AbortController: LegacyController, Response: LegacyResponse, Headers, DOMException,
    crypto: { getRandomValues: bytes => bytes.fill(10) }, TextDecoder, TextEncoder, ReadableStream,
    setTimeout: (callback, delay) => { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; }, clearTimeout: id => timers.delete(id),
  };
  const abort = load("../app/browser-abort.ts", context);
  const apis = load("../app/browser-web-apis.ts", context, { "./browser-abort.ts": abort });
  apis.installBrowserWebApis();
  return { context, timers, install: apis.installBrowserWebApis };
}

test("legacy cancellation keeps native signals, default/custom reasons and first-abort semantics", () => {
  const { context: { AbortController: Controller, AbortSignal: Signal }, install } = legacy();
  const controller = new Controller();
  assert.ok(controller.signal instanceof Signal);
  assert.equal(controller.signal.reason, undefined);
  controller.signal.throwIfAborted();
  const reason = new Error("Viewer closed playback");
  controller.abort(reason); controller.abort(new Error("Too late"));
  assert.equal(controller.signal.reason, reason);
  assert.throws(() => controller.signal.throwIfAborted(), error => error === reason);
  install(); assert.equal(controller.signal.reason, reason);
  const normal = new Controller(); normal.abort();
  assert.equal(normal.signal.reason.name, "AbortError");
  assert.equal(normal.signal.reason, normal.signal.reason);
  const primitive = new Controller(); primitive.abort(null);
  assert.throws(() => primitive.signal.throwIfAborted(), error => error === null);
});

test("legacy combined cancellation forwards the first reason and cleans all source listeners", () => {
  const { context: { AbortController: Controller, AbortSignal: Signal } } = legacy();
  const first = new Controller(), second = new Controller();
  const combined = Signal.any([first.signal, second.signal, first.signal]);
  assert.equal(first.signal.listeners.size, 1); assert.equal(second.signal.listeners.size, 1);
  second.abort("Closed"); first.abort("Ignored");
  assert.equal(combined.aborted, true); assert.equal(combined.reason, "Closed");
  assert.equal(first.signal.listeners.size, 0); assert.equal(second.signal.listeners.size, 0);
  const ready = Signal.any([first.signal, second.signal]); assert.equal(ready.reason, "Ignored");
  assert.equal(first.signal.listeners.size, 0);
  assert.equal(Signal.any([]).aborted, false);
  assert.throws(() => Signal.any([first.signal, null]), { name: "TypeError" });
  assert.throws(() => Signal.any(undefined), { name: "TypeError" });
});

test("legacy timeouts remain asynchronous, preserve TimeoutError and avoid timer overflow", () => {
  const { context: { AbortSignal: Signal }, timers } = legacy();
  const signal = Signal.timeout(0);
  assert.equal(signal.aborted, false);
  const timer = [...timers.values()][0]; assert.equal(timer.delay, 0); timer.callback();
  assert.equal(signal.aborted, true); assert.equal(signal.reason.name, "TimeoutError");
  timers.clear(); const long = Signal.timeout(2_147_483_650);
  const initial = [...timers.values()][0]; assert.equal(initial.delay, 2_147_483_647);
  timers.clear(); initial.callback(); assert.equal(long.aborted, false);
  const next = [...timers.values()][0]; assert.equal(next.delay, 3); next.callback(); assert.equal(long.aborted, true);
  for (const value of [-1, NaN, Infinity]) assert.throws(() => Signal.timeout(value), { name: "RangeError" });
});

test("native browser methods are preserved when compatibility setup runs repeatedly", () => {
  const methods = [AbortController.prototype.abort, AbortSignal.prototype.throwIfAborted, AbortSignal.timeout, AbortSignal.any, Response.json, crypto.randomUUID];
  const abort = load("../app/browser-abort.ts", { AbortSignal, AbortController, DOMException, setTimeout });
  const apis = load("../app/browser-web-apis.ts", { AbortSignal, AbortController, DOMException, Response, Headers, crypto }, { "./browser-abort.ts": abort });
  apis.installBrowserWebApis(); apis.installBrowserWebApis();
  assert.deepEqual([AbortController.prototype.abort, AbortSignal.prototype.throwIfAborted, AbortSignal.timeout, AbortSignal.any, Response.json, crypto.randomUUID], methods);
});

test("legacy progress parsing reaches a ready response without native Response.json", async () => {
  const { context } = legacy();
  const progress = load("../modules/acquisition/watch-progress.ts", context);
  const body = '{"type":"result","result":{"state":"ready","streamHref":"/watch/1/0"}}\n';
  const response = await progress.readWatchProgress(new context.Response(body, { headers: { "content-type": progress.WATCH_PROGRESS_TYPE } }), () => {});
  assert.equal((await response.json()).streamHref, "/watch/1/0");
  const custom = context.Response.json({ detail: "Retry" }, { status: 503, headers: { "retry-after": "2", "content-type": "application/problem+json" } });
  assert.equal(custom.status, 503); assert.equal(custom.headers.get("retry-after"), "2");
  assert.equal(custom.headers.get("content-type"), "application/problem+json");
  assert.throws(() => context.Response.json(undefined), { name: "TypeError" });
  assert.match(context.crypto.randomUUID(), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
});

test("actual resume and retry code work with legacy cancellation and stop before another request", async () => {
  const { context, timers } = legacy();
  const delays = load("../app/browser-timers.ts", context);
  const retry = load("../app/torbox-retry.ts", context, { "./browser-timers.ts": delays });
  const resume = load("../app/resume-source.ts", context, { "./torbox-retry.ts": retry, "./watch/playback-target.ts": {} });
  const controller = new context.AbortController(); let calls = 0;
  assert.equal(await resume.previousPlaybackSource({ tvdbId: 1, mediaType: "movie" }, "tv", () => {}, controller.signal, { fetcher: async () => { calls++; return context.Response.json({ state: "missing" }); } }), null);
  assert.equal(calls, 1);
  const pending = retry.fetchWithTorBoxRetry("/watch", { signal: controller.signal }, () => {}, { fetcher: async () => { calls++; return context.Response.json({ type: "https://novi.local/problems/torbox_stream_temporarily_unavailable" }, { status: 503, headers: { "retry-after": "1" } }); } });
  while (!timers.size) await new Promise(resolve => setImmediate(resolve));
  controller.abort("Closed on TV");
  await assert.rejects(pending, error => error === "Closed on TV");
  assert.equal(timers.size, 0); assert.equal(calls, 2);
  await assert.rejects(resume.previousPlaybackSource({ tvdbId: 1, mediaType: "movie" }, "tv", () => {}, controller.signal), error => error === "Closed on TV");
  assert.equal(calls, 2);
});

test("actual Watch Now reaches a streamed ready source on legacy browser APIs", async () => {
  const { context } = legacy(); const paths = [];
  const progress = load("../modules/acquisition/watch-progress.ts", context);
  context.fetch = async (path, init) => {
    paths.push(path);
    assert.equal(init.signal.aborted, false);
    if (path === "/api/v1/devices/register") return context.Response.json({});
    if (path === "/api/v1/playback/resume") return context.Response.json({ state: "missing" });
    assert.equal(path, "/api/v1/acquisition/watch");
    assert.equal(JSON.parse(init.body).phase, "acquire");
    return new context.Response('{"type":"result","result":{"state":"ready","streamHref":"/watch/1/0"}}\n', { headers: { "content-type": progress.WATCH_PROGRESS_TYPE } });
  };
  const delays = load("../app/browser-timers.ts", context);
  const retry = load("../app/torbox-retry.ts", context, { "./browser-timers.ts": delays });
  const resume = load("../app/resume-source.ts", context, { "./torbox-retry.ts": retry, "./watch/playback-target.ts": {} });
  const acquisition = load("../app/acquisition-client.ts", context, {
    "./resume-source": resume, "./torbox-retry": retry, "./browser-timers.ts": delays, "../modules/acquisition/watch-progress.ts": progress,
    "./client-device": { clientDeviceId: () => "device_tv", measuredWebDeviceForPlayback: async () => ({ id: "device_tv" }) },
    "@/modules/accounts/client": { getActiveAccount: () => ({ id: "viewer" }) },
  });
  const controller = new context.AbortController();
  assert.equal(await acquisition.acquireWatch({ tvdbId: 1, mediaType: "movie", name: "Movie", year: "2000" }, { kind: "title" }, () => {}, controller.signal), "/watch/1/0");
  assert.deepEqual(paths, ["/api/v1/devices/register", "/api/v1/playback/resume", "/api/v1/acquisition/watch"]);
});
