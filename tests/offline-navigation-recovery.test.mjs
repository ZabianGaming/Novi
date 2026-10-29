import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { startOfflineRecovery, recoveryTarget } from "../public/offline-recovery.js";

function navigation(fetch, abortImmediately = false, cachedShell = () => new Response("Offline player"), path = "/") {
  const handlers = {}; const saved = []; let fallbackReads = 0;
  vm.runInNewContext(readFileSync(new URL("../public/offline-sw.js", import.meta.url), "utf8"), {
    self: { location: { origin: "https://novi.test" }, addEventListener: (name, handler) => { handlers[name] = handler; } }, URL, AbortController, Response,
    setTimeout: (callback, ms) => ms === 300 ? setTimeout(callback, 0) : abortImmediately ? setTimeout(callback, 0) : setTimeout(callback, ms), clearTimeout,
    caches: { open: async () => ({ match: async () => { fallbackReads++; return cachedShell(); }, put: (...args) => saved.push(args) }) }, fetch,
  });
  let response;
  handlers.fetch({ request: { method: "GET", mode: "navigate", redirect: "manual", url: new URL(path, "https://novi.test").href }, respondWith: value => { response = value; } });
  return { response, saved, fallbackReads: () => fallbackReads };
}
test("navigation retries a transient connection failure without displaying or caching the offline shell", async () => {
  let calls = 0;
  const f = navigation(async (_request, options) => { calls++; assert.equal(options.cache, "no-store"); if (calls === 1) throw new TypeError("Network reconnecting"); return new Response("Novi homepage"); });
  assert.equal(await (await f.response).text(), "Novi homepage");
  assert.equal(calls, 2); assert.equal(f.fallbackReads(), 0); assert.equal(f.saved.length, 0);
});

test("navigation leaves login redirects to the browser without following or retrying them", async () => {
  let calls = 0;
  // Browser fetch exposes a manual HTTP redirect as an opaque-redirect response.
  const redirect = { type: "opaqueredirect", status: 0, redirected: false };
  const f = navigation(async (_request, options) => { calls++; assert.equal(options.redirect, "manual"); return redirect; });
  assert.equal(await f.response, redirect);
  assert.equal(calls, 1); assert.equal(f.fallbackReads(), 0); assert.equal(f.saved.length, 0);
});

test("redirected cached shell remains usable for offline fallback and explicit player navigation", async () => {
  function cachedShell() {
    const response = new Response("Offline player", { headers: { "content-type": "text/html; charset=utf-8", "x-shell": "public" } });
    Object.defineProperties(response, { redirected: { value: true }, url: { value: "https://novi.test/offline" } });
    return response;
  }
  for (const path of ["/", "/offline.html"]) {
    let calls = 0;
    const f = navigation(async () => { calls++; throw new TypeError("Offline"); }, false, cachedShell, path);
    const response = await f.response;
    assert.equal(response.redirected, false, "Safari navigation must not receive followed response metadata");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(response.headers.get("x-shell"), "public");
    assert.equal(await response.text(), "Offline player");
    assert.equal(calls, path === "/" ? 2 : 0); assert.equal(f.fallbackReads(), 1); assert.equal(f.saved.length, 0);
  }
});
test("navigation retries timeout and temporary gateway failure, while genuine offline still opens cached Files playback", async () => {
  let calls = 0;
  const timed = navigation((_request, { signal }) => ++calls === 1 ? new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("timeout")))) : Promise.resolve(new Response("Recovered")), true);
  assert.equal(await (await timed.response).text(), "Recovered"); assert.equal(calls, 2);
  calls = 0;
  const gateway = navigation(async () => new Response(++calls === 1 ? "Starting" : "Ready", { status: calls === 1 ? 503 : 200 }));
  assert.equal(await (await gateway.response).text(), "Ready"); assert.equal(calls, 2);
  calls = 0;
  const offline = navigation(async () => { calls++; throw new TypeError("Offline"); });
  assert.equal(await (await offline.response).text(), "Offline player"); assert.equal(calls, 2); assert.equal(offline.fallbackReads(), 1);
});

const flush = () => new Promise(resolve => setImmediate(resolve));
function fixture(fetchStatus, overrides = {}) {
  const values = new Map(); const navigations = [], messages = [], calls = [];
  const onlineTarget = new EventTarget();
  const options = { target: "/title/movie/77?resume=1#player", location: { origin: "https://novi.test", replace: target => navigations.push(target) }, storage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }, fetchStatus: async (...args) => { calls.push(args); return fetchStatus(...args); }, onStatus: message => messages.push(message), canNavigate: () => true, onlineTarget, delays: [0, 0, 0], ...overrides };
  return { options, navigations, messages, calls, onlineTarget };
}
const ready = () => Response.json({ provider: "supabase", configured: true });
test("fallback recovery probes the public uncached API and returns to the original page after a transient failure", async () => {
  let attempts = 0;
  const f = fixture(async () => { if (++attempts === 1) throw Error("Reconnecting"); return ready(); });
  const cancel = startOfflineRecovery(f.options); await flush();
  assert.deepEqual(f.navigations, [f.options.target]); assert.equal(f.calls.length, 2);
  assert.ok(f.calls.every(([path, init]) => path === "/api/v1/auth/config" && init.cache === "no-store" && init.credentials === "same-origin"));
  startOfflineRecovery(f.options); await flush();
  assert.equal(f.calls.length, 2); assert.match(f.messages.at(-1), /not finished loading/); cancel();
});
test("genuine outage is bounded and an online event can recover afterward", async () => {
  let available = false;
  const f = fixture(async () => { if (!available) throw Error("Offline"); return ready(); });
  const cancel = startOfflineRecovery(f.options); await flush();
  assert.equal(f.calls.length, 3); assert.equal(f.navigations.length, 0);
  available = true; f.onlineTarget.dispatchEvent(new Event("online")); await flush();
  assert.equal(f.navigations.length, 1); cancel();
});
test("explicit offline player and selecting a local file never trigger automatic navigation", async () => {
  assert.equal(recoveryTarget({ pathname: "/offline.html", search: "?x=1" }), null);
  assert.equal(recoveryTarget({ pathname: "//other.test" }), "/");
  assert.equal(recoveryTarget({ pathname: "/watch/1/2", search: "?resume=1", hash: "#video" }), "/watch/1/2?resume=1#video");
  const explicit = fixture(ready, { target: null }); startOfflineRecovery(explicit.options); await flush(); assert.equal(explicit.calls.length, 0);
  let resolve; const f = fixture(() => new Promise(done => { resolve = done; }));
  const cancel = startOfflineRecovery(f.options); await flush(); cancel(); resolve(ready()); await flush();
  assert.equal(f.navigations.length, 0);
  const selected = fixture(ready, { canNavigate: () => false });
  startOfflineRecovery(selected.options); await flush(); assert.equal(selected.calls.length, 0);
  const restored = fixture(ready); const backgrounded = startOfflineRecovery(restored.options); backgrounded(); await flush();
  assert.equal(restored.navigations.length, 0);
  startOfflineRecovery(restored.options); await flush(); assert.equal(restored.navigations.length, 1);
});
test("non-Novi responses and unavailable browser storage cannot cause redirect loops", async () => {
  const f = fixture(async () => new Response("Captive portal", { headers: { "content-type": "text/html" } }));
  const cancel = startOfflineRecovery(f.options); await flush(); assert.equal(f.calls.length, 3); assert.equal(f.navigations.length, 0); cancel();
  const blocked = fixture(ready, { storage: { getItem() { throw Error("Disabled"); }, setItem() { throw Error("Disabled"); } } });
  startOfflineRecovery(blocked.options); await flush(); assert.equal(blocked.navigations.length, 0); assert.match(blocked.messages.at(-1), /Select Retry Novi/);
});
