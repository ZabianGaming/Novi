import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { isInstalledWebos, installedWebosBack, installWebosLifecycle } from "../app/tv/webos.ts";
import { tvDisplayBootstrap } from "../app/tv/bootstrap.ts";
import { buildWebos } from "../scripts/build-webos.mjs";
import { registerOfflineWorker } from "../app/offline-worker-registration.ts";
import { validProgress } from "../modules/playback/progress-record.ts";
import { resumablePlayback } from "../modules/playback/progress-policy.ts";

test("restricted optional webview APIs cannot crash login startup", async () => {
  const denied = () => { throw new DOMException("Denied", "SecurityError"); };
  const view = Object.defineProperty({}, "PalmSystem", { get: denied });
  assert.equal(isInstalledWebos(view), false);
  assert.equal(isInstalledWebos({ PalmSystem: Object.defineProperty({}, "identifier", { get: denied }) }), false);
  const attributes = {};
  const context = { localStorage: { getItem: () => "auto" }, navigator: { userAgent: "Web0S" }, document: { documentElement: { style:{}, setAttribute: (key, value) => attributes[key] = value } } };
  Object.defineProperty(context, "PalmSystem", { get: denied });
  assert.doesNotThrow(() => vm.runInNewContext(tvDisplayBootstrap, context));
  assert.equal(attributes["data-novi-tv"], "true");
  assert.equal(attributes["data-novi-webos-app"], "false");
  for (const nav of [{}, Object.defineProperty({}, "serviceWorker", { get: denied }), { serviceWorker: { register: denied } }, { serviceWorker: { register: () => Promise.reject(new Error("unavailable")) } }]) assert.doesNotThrow(() => registerOfflineWorker(nav));
  let registered;
  registerOfflineWorker({ serviceWorker: { register: path => { registered = path; return Promise.resolve({}); } } });
  assert.equal(registered, "/offline-sw.js");
  await new Promise(resolve => setImmediate(resolve));
});

test("installed identity survives hosted sign-in navigation without changing browser mode", () => {
  for (const identifier of ["org.novi.tv", "org.novi.tv.preview", "org.novi.tv.preview 123", "com.webos.app.browser", "org.novi.tv.other", "org.novi.tv.preview.bad", ""]) {
    const attributes = {}, PalmSystem = { identifier };
    vm.runInNewContext(tvDisplayBootstrap, { PalmSystem, localStorage: { getItem: () => "standard" }, navigator: { userAgent: "Chrome" }, document: { documentElement: { style:{}, setAttribute: (key, value) => attributes[key] = value } } });
    assert.equal(attributes["data-novi-webos-app"], String(isInstalledWebos({ PalmSystem })));
    assert.equal(attributes["data-novi-tv"], String(isInstalledWebos({ PalmSystem })));
  }
  assert.equal(isInstalledWebos({}), false);
});

test("old installed launchers enter TV Home while the regular website stays unchanged", () => {
  for (const installed of [false, true]) for (const pathname of ["/", "/login", "/tv", "/tv/title/movie/1", "/tv-tools"]) {
    let destination; const attributes = {},style={};
    vm.runInNewContext(tvDisplayBootstrap, { PalmSystem: { identifier: installed ? "org.novi.tv.preview 123" : "com.webos.app.browser" }, location: { pathname, replace: path => destination = path }, localStorage: { getItem: () => "standard" }, navigator: { userAgent: "Chrome" }, document: { documentElement: { style, setAttribute: (key, value) => attributes[key] = value } } });
    assert.equal(destination, installed && pathname === "/" ? "/tv" : undefined);
    const tv = /^\/tv(?:\/|$)/.test(pathname);
    assert.equal(style.backgroundColor,tv?"#080b14":undefined);
    assert.equal(attributes["data-novi-tv-interface"], String(tv));
    assert.equal(attributes["data-novi-tv"], String(tv || installed));
  }
});

test("installed Back confirms root exit, otherwise navigates within Novi", () => {
  const actions = [], view = { location: { pathname: "/", assign: path => actions.push(path) }, history: { length: 4, back: () => actions.push("back") }, confirm: () => false, close: () => actions.push("close") };
  installedWebosBack(view); assert.deepEqual(actions, []);
  view.confirm = () => true; installedWebosBack(view); assert.deepEqual(actions, ["close"]);
  view.location.pathname = "/movies"; installedWebosBack(view); assert.equal(actions.at(-1), "back");
  view.history.length = 1; installedWebosBack(view); assert.equal(actions.at(-1), "/");
  view.location.pathname = "/tv/title/movie/42"; installedWebosBack(view); assert.equal(actions.at(-1), "/tv");
  view.location.pathname = "/tv"; view.location.search = "?view=search"; installedWebosBack(view); assert.equal(actions.at(-1), "/tv");
  view.location.search = ""; installedWebosBack(view); assert.equal(actions.at(-1), "close");
});

test("suspension pauses video before existing persistence without autoplay on return", () => {
  let callback, capture, disposed = false;
  const videos = [{ paused: false, pause() { this.paused = true; } }, { paused: true, pause() { throw new Error("already paused"); } }];
  const doc = { visibilityState: "hidden", querySelectorAll: () => videos, addEventListener: (type, fn, flag) => { assert.equal(type, "visibilitychange"); callback = fn; capture = flag; }, removeEventListener: (type, fn, flag) => { assert.equal(type, "visibilitychange"); assert.equal(fn, callback); assert.equal(flag, true); disposed = true; } };
  const dispose = installWebosLifecycle(doc); assert.equal(capture, true); callback(); assert.equal(videos[0].paused, true);
  doc.visibilityState = "visible"; callback(); assert.equal(videos[0].paused, true); dispose(); assert.equal(disposed, true);
});

test("launcher handles offline, network failure and a bounded credential-free handoff", async () => {
  const source = await readFile(new URL("../installer/webos/launcher.js", import.meta.url), "utf8");
  assert.equal(ts.transpile(source, { target: ts.ScriptTarget.ES5, removeComments: true }).replace(/\s/g, ""), ts.transpile(source, { target: ts.ScriptTarget.ESNext, removeComments: true }).replace(/\s/g, ""));
  for (const scenario of ["offline", "failure", "success"]) {
    const elements = Object.fromEntries(["status", "retry", "exit", "server"].map(id => [id, { addEventListener() {}, focus() {}, textContent: "" }]));
    let request, destination, timeout;
    vm.runInNewContext(source, { window: { NOVI_TV_CONFIG: { origin: "https://novi-cloud-preview.kellar-drew.workers.dev" }, location: { replace: url => destination = url }, addEventListener() {} }, navigator: { onLine: scenario !== "offline" }, document: { getElementById: id => elements[id] }, AbortController, setTimeout: (fn, ms) => { timeout = ms; return 1; }, clearTimeout() {}, fetch: (url, options) => { request = { url, options }; return scenario === "failure" ? Promise.reject(new Error("offline")) : Promise.resolve({}); } });
    await new Promise(resolve => setImmediate(resolve));
    if (scenario === "offline") { assert.equal(request, undefined); assert.match(elements.status.textContent, /offline/); }
    else { assert.equal(timeout, 8000); assert.equal(request.options.credentials, "omit"); assert.equal(request.options.mode, "no-cors"); assert.ok(request.options.signal); }
    if (scenario === "success") assert.equal(destination, "https://novi-cloud-preview.kellar-drew.workers.dev/tv");
    if (scenario === "failure") { assert.equal(destination, undefined); assert.equal(elements.retry.disabled, false); assert.match(elements.status.textContent, /Could not reach/); }
  }
  await assert.rejects(buildWebos("https://private-token.example"), /custom origins/);
});

test("standalone saved sign-in distinguishes token rejection from a temporary outage", async () => {
  const source = await readFile(new URL("../installer/webos/standalone/launcher.js", import.meta.url), "utf8");
  for (const outcome of ["legacy rejection", "modern rejection", "offline", "server error", "unclassified rejection"]) {
    const elements = new Map();
    const byId = id => {
      if (!elements.has(id)) elements.set(id, {
        querySelectorAll: () => [], querySelector: () => ({}), setAttribute() {}, addEventListener() {}, focus() {}, scrollTo() {},
        getBoundingClientRect: () => ({ top: 100, bottom: 150 }),
        contains: () => false, closest: () => null, classList: { add() {}, remove() {}, toggle() {} },
      });
      return elements.get(id);
    };
    let removed = false, attempts = 0;
    const window = {
      NOVI_TV_CONFIG: { origin: "https://preview.example" },
      localStorage: { getItem: () => "saved", removeItem: () => { removed = true; } },
      addEventListener() {}, innerHeight: 1080, scrollY: 0,
    };
    const document = { getElementById: byId, body: byId("body"), addEventListener() {} };
    const fetch = async (url, options) => {
      if (url.includes("section=config")) return { ok: true, json: async () => ({ url: "https://auth.example", publishableKey: "public" }) };
      attempts++;
      assert.deepEqual(JSON.parse(options.body), { refresh_token: "saved" });
      if (outcome === "offline") throw new Error("offline");
      const body = outcome === "legacy rejection" ? { error: "invalid_grant" } :
        outcome === "modern rejection" ? { code: "refresh_token_not_found" } : {};
      return { ok: false, status: outcome === "server error" ? 503 : 400, json: async () => body };
    };
    vm.runInNewContext(source, { window, document, fetch, URL, AbortController, setTimeout, clearTimeout });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attempts, 1);
    assert.equal(removed, outcome === "legacy rejection" || outcome === "modern rejection", outcome);
    const canRetry = outcome === "offline" || outcome === "server error";
    assert.equal(byId("retry-session").hidden, !canRetry, outcome);
    if (canRetry) {
      byId("retry-session").onclick();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(attempts, 2, outcome);
    }
  }
});

test("IPK QR login verifies both account identities before persisting its own refresh token", async () => {
  const source = await readFile(new URL('../installer/webos/standalone/launcher.js', import.meta.url), 'utf8');
  for (const outcome of ['success', 'wrong-auth-user', 'wrong-novi-user', 'cancelled']) {
    const elements = new Map(), writes = [], calls = [];
    const byId = id => {
      if (!elements.has(id)) elements.set(id, { querySelectorAll: () => [], querySelector: () => ({}),
        setAttribute() {}, addEventListener() {}, focus() {}, scrollTo() {}, contains: () => false, closest: () => null,
        getBoundingClientRect: () => ({ top: 100, bottom: 150 }), classList: { add() {}, remove() {}, toggle() {} } });
      return elements.get(id);
    };
    let pairingOptions, updateTag = 'webos-v9.0.0';
    const window = { NOVI_TV_CONFIG: { origin: 'https://preview.example', version: '0.6.22', releaseChannel: 'production' },
      createNoviTvPairing: (_root, options) => { pairingOptions = options; return { show() {}, hide() {}, buttons: () => [], cancelForPassword: () => true }; },
      localStorage: { getItem: () => null, setItem: (...args) => writes.push(args) },
      addEventListener() {}, innerHeight: 1080, scrollY: 0 };
    const fetch = async (url, options) => {
      calls.push({ url, options });
      const body = url.includes('section=config') ? { url: 'https://auth.example', publishableKey: 'public' } :
        url.endsWith('/verify') ? { user: { id: outcome === 'wrong-auth-user' ? 'other-user' : 'approved-user' }, access_token: 'tv-access', refresh_token: 'tv-refresh' } :
          url.includes('section=updates') ? { release: { version: '9.0.0', tag: updateTag } } : { userId: outcome === 'wrong-novi-user' ? 'other-user' : 'approved-user' };
      return { ok: true, json: async () => body };
    };
    vm.runInNewContext(source, { window, document: { getElementById: byId, body: byId('body'), addEventListener() {} }, fetch, URL, AbortController, setTimeout, clearTimeout });
    pairingOptions.onSignInState(true);
    assert.equal(byId('login-layout').hidden, true); assert.equal(byId('auth-spinner').hidden, false);
    assert.equal(byId('status').textContent, 'Logging in…');
    pairingOptions.onSignInState(false);
    assert.equal(byId('login-layout').hidden, false); assert.equal(byId('auth-spinner').hidden, true);
    const result = pairingOptions.onSession({ grant: { userId: 'approved-user', tokenHash: 'one-time-hash' } }, () => outcome !== 'cancelled');
    if (outcome === 'success') {
      await result; assert.deepEqual(writes, [['novi.tv.auth.v1:https://preview.example', 'tv-refresh']]);
      assert.equal(calls.at(-1).options.headers.Authorization, 'Bearer tv-access');
      const verify = calls.find(call => call.url.endsWith('/verify'));
      assert.deepEqual(JSON.parse(verify.options.body), { token_hash: 'one-time-hash', type: 'email' });
      assert.equal(verify.options.credentials, 'omit');
      byId('check-for-updates').onclick(); await new Promise(resolve => setImmediate(resolve));
      assert.doesNotMatch(byId('update-availability').textContent, /9\.0\.0 is available/, 'production client ignores an older backend offering preview releases');
      updateTag = 'webos-production-v9.0.0';
      byId('check-for-updates').onclick(); await new Promise(resolve => setImmediate(resolve));
      assert.match(byId('update-availability').textContent, /9\.0\.0 is available/);
    } else { await assert.rejects(result, /Sign-in changed/); assert.equal(writes.length, 0); }
  }
});

test("packaged playback resumes, applies default captions, saves progress, and restores focus", async () => {
  const source = await readFile(new URL("../installer/webos/standalone/player.js", import.meta.url), "utf8");
  const elements = new Map();
  const timers = new Map();
  let timerId = 0;
  const element = id => {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {
        hidden: false, paused: true, currentTime: 0, duration: 1200, readyState: 2, style: { setProperty() {} },
        classList: { add: name => classes.add(name), remove: name => classes.delete(name), toggle() {}, contains: name => classes.has(name) },
        focus() { document.activeElement = this; }, click() { this.onclick?.(); }, setAttribute() {}, addEventListener() {}, canPlayType: () => "probably",
        showModal() { this.open = true; }, close() { this.open = false; }, contains: () => true,
        load() {}, play() { this.paused = false; return Promise.resolve(); },
        pause() { this.paused = true; }, removeAttribute() { delete this.src; },
        appendChild(child) { this.child = child; },
      });
    }
    return elements.get(id);
  };
  const lifecycle = {}, storage = new Map();
  let tick;
  const window = { addEventListener(name, callback) { lifecycle[name] = callback; } };
  const document = { getElementById: element, addEventListener(name, callback) { lifecycle[name] = callback; }, createElement: () => ({ track: {}, remove() {} }) };
  const sandbox = {
    window, document, URL, URLSearchParams, AbortController, Blob, crypto,
    localStorage: { getItem: key => storage.get(key) ?? (key === "novi.tv.playback-device" ? "device_" + "a".repeat(32) : null), setItem: (key, value) => storage.set(key, value) },
    screen: { width: 1920, height: 1080 }, matchMedia: () => ({ matches: false }),
    setTimeout(fn, ms) { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: id => timers.delete(id), setInterval(fn, ms) { assert.equal(ms, 10000); tick = fn; return 1; }, clearInterval() {},
  };
  vm.runInNewContext(source, sandbox);
  const calls = [];
  const key = "series:7:s1:e2";
  let rejectCaptions = false, rejectCompletion = true, offline = false, legacyKeepalive = false;
  let reviewedCredits = false;
  let communityResult = {};
  const api = async (op, body, _signal, query, keepalive) => {
    calls.push({ op, body, query, keepalive });
    // Chromium before 81 (older webOS) refuses keepalive requests that need a CORS preflight.
    if (op === "progress" && body && keepalive && legacyKeepalive) throw new TypeError("Preflight request for request with keepalive specified is currently not supported");
    if (op === "progress" && !body) return {
      userId: "account", resumeStates: [{ key, generation: 2 }],
      items: [{ key, positionSeconds: 240, resumeGeneration: 2 }],
    };
    if (op === "progress" && body?.completed && rejectCompletion) {
      rejectCompletion = false;
      throw new Error("Temporary write failure");
    }
    if (op === "progress" && body) {
      if (offline) throw new Error("Offline");
      return { state: "saved" };
    }
    if (op === "resume") return { streamHref: "/watch/11/22" };
    if (op === "acquire") return { streamHref: "/watch/33/44" };
    if (op === "resolve") return { sourceId: "source_torbox_11_22", canonicalItemId: "item_movie_tvdb_7" };
    if (op === "delivery") return { streamUrl: "https://media.example/stream", playSessionId: "session_test",
      ...(calls.filter(call => call.op === "delivery").length === 1 ? { episodeMarkers: { intro: { startSeconds: 15, endSeconds: 35, durationSeconds: 1200 } } } : {}),
      ...(reviewedCredits ? { episodeMarkers: { credits: { startSeconds: 1000, durationSeconds: 1200 } } } : {}) };
    if (op === "community-intro") return communityResult;
    if (op === "captions") {
      if (rejectCaptions) throw new Error("No captions");
      return { vtt: "WEBVTT\n" };
    }
    return {};
  };
  let restored, completed, closedProgress;
  const reports = [];
  const player = window.createNoviPlayer(api, button => { restored = button; }, context => { completed = context; }, () => true,
    (_context, position, duration, finished) => { closedProgress = { position, duration, finished }; },
    (code, category, severity, message, subject, detail) => reports.push({ code, severity, subject, detail }));
  const returnTo = {};
  player.open({ tvdbId: 7, mediaType: "series", name: "Example", season: 1, episode: 2 }, returnTo);
  await new Promise(resolve => setImmediate(resolve));
  const video = element("player-video");
  assert.equal(element("player").open, true);
  assert.equal(video.src, "https://media.example/stream");
  assert.equal(element("player-spinner").hidden, false);
  let resumeClock = 0, ignoreResume = true;
  Object.defineProperty(video, "currentTime", {
    configurable: true, get: () => resumeClock,
    set: value => { if (!ignoreResume) resumeClock = value; },
  });
  video.onloadedmetadata();
  assert.equal(video.currentTime, 0);
  assert.equal(video.paused, true, "an ignored early seek must not start playback at zero");
  ignoreResume = false;
  video.oncanplay();
  assert.equal(video.currentTime, 240);
  assert.equal(video.paused, true, "assigning the resume time does not confirm playback");
  video.onseeked();
  assert.equal(video.paused, false);
  video.onplaying();
  assert.equal(element("player-spinner").hidden, true);
  const skipIntro = element("player-skip-intro");
  assert.equal(skipIntro.hidden, true, "The intro action is hidden after resume past the intro");
  video.currentTime = 14;
  video.ontimeupdate();
  assert.equal(skipIntro.hidden, true, "The cold open plays before the action appears");
  video.currentTime = 15;
  video.ontimeupdate();
  assert.equal(skipIntro.hidden, false);
  skipIntro.focus();
  player.keydown({ keyCode: 13, target: skipIntro, preventDefault() {} });
  assert.equal(video.currentTime, 33);
  assert.equal(video.paused, false);
  assert.equal(skipIntro.hidden, true);
  assert.equal(document.activeElement, element("player-toggle"));
  video.currentTime = 240;
  video.ontimeupdate();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(video.child.track.mode, "showing");
  element("player-subs-off").onclick();
  video.onplaying();
  assert.equal(video.child.track.mode, "disabled");
  assert.equal(calls.filter(call => call.op === "captions").length, 1);
  const timeline = element("player-timeline");
  let mediaTime = 240;
  Object.defineProperty(video, "currentTime", { configurable: true, get: () => mediaTime, set() {} });
  timeline.value = "330";
  timeline.oninput();
  video.ontimeupdate();
  assert.equal(timeline.value, 330);
  assert.equal(element("player-time").textContent, "5:30");
  assert.equal(element("player-remaining").textContent, "−14:30");
  mediaTime = 330;
  Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: mediaTime });
  video.onseeked();
  video.error = { code: 3 };
  video.currentTime = 0;
  rejectCaptions = true;
  element("player-replace").onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(call => call.op === "delivery").at(-1).body.startPositionSeconds, 330);
  video.error = null;
  video.onloadedmetadata();
  video.onseeked();
  video.onplaying();
  await new Promise(resolve => setImmediate(resolve));
  video.currentTime = 15;
  video.ontimeupdate();
  assert.equal(skipIntro.hidden, true, "A replacement with no markers cannot use the previous file's intro");
  element("player-subs-on").onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(element("player-notice").textContent, "Captions unavailable.");
  // Issue #43: failed subtitles are logged, and Try Another Subtitle still offers a new search.
  const captionReports = reports.filter(report => report.code === "captions_failed");
  assert.deepEqual(captionReports.map(report => [report.severity, report.subject, report.detail.step]), [["error", "series:7:s1:e2", "automatic"], ["error", "series:7:s1:e2", "manual"]]);
  const searchAgain = element("player-captions-next");
  assert.equal(searchAgain.hidden, false);
  rejectCaptions = false;
  searchAgain.onclick();
  assert.equal(element("player-notice").textContent, "Searching for subtitles...");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(call => call.op === "captions").at(-1).body !== null, true, "the search runs as Try Another (POST)");
  assert.equal(video.child.track.mode, "showing");
  [...timers.values()].find(timer => timer.ms === 3500).fn();
  assert.equal(element("player-controls").classList.contains("controls-hidden"), true);
  // Buffering keeps the overlay (notice + spinner) up until playback resumes.
  video.onwaiting();
  assert.equal(element("player-notice").textContent, "Buffering...");
  assert.equal(element("player-spinner").hidden, false);
  assert.equal(element("player-controls").classList.contains("controls-hidden"), false);
  assert.equal([...timers.values()].some(timer => timer.ms === 3500), false, "no auto-hide while buffering");
  video.readyState = 4;
  video.ontimeupdate();
  assert.equal(element("player-notice").textContent, "");
  assert.equal(element("player-spinner").hidden, true);
  [...timers.values()].filter(timer => timer.ms === 3500).at(-1).fn();
  assert.equal(element("player-controls").classList.contains("controls-hidden"), true);
  video.readyState = 2;
  video.paused = true;
  video.onpause();
  assert.equal(element("player-controls").classList.contains("controls-hidden"), false);
  assert.equal([...timers.values()].some(timer => timer.ms === 3500), false);
  element("player-restart").onclick();
  assert.equal(video.currentTime, 0);
  assert.equal(element("player-time").textContent, "0:00");
  assert.equal(element("player-remaining").textContent, "−20:00");
  video.currentTime = 1079;
  video.ontimeupdate();
  assert.equal(calls.some(call => call.op === "progress" && call.body?.completed), false);
  video.currentTime = 1080;
  video.ontimeupdate();
  video.ontimeupdate();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(completed.tvdbId, 7);
  video.currentTime = 300;
  assert.equal(player.keydown({ keyCode: 461, preventDefault() {} }), true);
  assert.equal(element("player").open, false);
  assert.equal(restored, returnTo);
  const completions = calls.filter(call => call.op === "progress" && call.body?.completed);
  const saved = completions[0].body;
  assert.equal(saved.key, key);
  assert.equal(saved.expectedUserId, "account");
  assert.equal(saved.resumeGeneration, 2);
  assert.equal(saved.positionSeconds, 1080);
  assert.equal(saved.completed, true);
  assert.equal(completions.length, 2);
  assert.deepEqual(completions[1].body, saved);
  assert.match(saved.playbackHref, /^\/watch\/33\/44\?/);
  assert.equal(calls.at(-1).op, "stop");

  player.open({ tvdbId: 7, mediaType: "series", name: "Example", season: 1, episode: 2, startOver: true }, returnTo);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(call => call.op === "delivery").at(-1).body.startPositionSeconds, 0);
  video.currentTime = 0;
  video.onloadedmetadata();
  video.onplaying();
  video.currentTime = 23;
  video.ontimeupdate();
  tick();
  const periodic = calls.filter(call => call.op === "progress" && call.body).at(-1);
  assert.equal(periodic.body.positionSeconds, 23);
  assert.equal(periodic.body.explicitCheckpoint, true);
  assert.equal(periodic.keepalive, false);
  await new Promise(resolve => setImmediate(resolve));
  offline = true;
  video.currentTime = 24;
  document.webkitHidden = true;
  lifecycle.webkitvisibilitychange();
  assert.equal(video.paused, true);
  assert.equal(calls.filter(call => call.op === "progress" && call.body).at(-1).keepalive, true);
  Object.defineProperty(video, "currentTime", { configurable: true, get: () => 24, set() {} });
  timeline.value = "330";
  timeline.oninput();
  player.keydown({ keyCode: 461, preventDefault() {} });
  assert.deepEqual(closedProgress, { position: 24, duration: 1200, finished: false });
  const checkpoint = calls.filter(call => call.op === "progress" && call.body).at(-1).body;
  assert.equal(checkpoint.positionSeconds, 24);
  assert.equal(checkpoint.explicitCheckpoint, true);
  assert.equal(resumablePlayback(validProgress(checkpoint)), true);
  assert.equal(resumablePlayback(validProgress({ ...checkpoint, explicitCheckpoint: false })), false);
  await new Promise(resolve => setImmediate(resolve));
  offline = false;
  const relaunched = window.createNoviPlayer(api, () => {});
  assert.equal(relaunched.hasPendingProgress(), true);
  const before = calls.length;
  await relaunched.syncProgress("another-account");
  assert.equal(calls.length, before);
  await relaunched.syncProgress("account");
  assert.equal(calls.at(-1).body.positionSeconds, 24);
  assert.equal(relaunched.hasPendingProgress(), false);

  document.webkitHidden = false;
  Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 0 });
  relaunched.open({ tvdbId: 8, mediaType: "movie", name: "Movie" }, returnTo);
  await new Promise(resolve => setImmediate(resolve));
  video.onloadedmetadata();
  video.onplaying();
  video.currentTime = 17;
  lifecycle.pagehide({ persisted: false });
  assert.equal(calls.filter(call => call.op === "progress" && call.body).at(-1).body.positionSeconds, 17);
  video.currentTime = 19;
  element("player-close").onclick();
  const closed = calls.filter(call => call.op === "progress" && call.body).at(-1);
  assert.equal(closed.body.key, "movie:8");
  assert.equal(closed.body.positionSeconds, 19);
  assert.equal(closed.keepalive, true);

  // Issue #26: a TV that refuses keepalive still saves the exit position right away.
  relaunched.open({ tvdbId: 8, mediaType: "movie", name: "Movie" }, returnTo);
  await new Promise(resolve => setImmediate(resolve));
  video.onloadedmetadata();
  video.onplaying();
  legacyKeepalive = true;
  video.currentTime = 1195;
  element("player-close").onclick();
  await relaunched.whenSaved();
  const exits = calls.filter(call => call.op === "progress" && call.body && call.body.positionSeconds === 1195);
  assert.deepEqual(exits.map(call => call.keepalive), [true, false]);
  assert.equal(exits[1].body.completed, true);
  assert.equal(relaunched.hasPendingProgress(), false, "the ordinary retry clears the outbox");
  legacyKeepalive = false;

  let advanced = 0;
  const next = element("player-next");
  const openEpisode = async (episodeAutoplay, nearEnd = true) => {
    video.ended = false;
    video.currentTime = 0;
    relaunched.open({ tvdbId: 7, mediaType: "series", name: "Example", season: 1, episode: 2, startOver: true,
      nextEpisode: { seasonNumber: 2, episodeNumber: 1 }, episodeAutoplay }, returnTo, (isCurrent, commit) => { if (isCurrent()) { commit(); advanced++; } });
    await new Promise(resolve => setImmediate(resolve));
    video.onloadedmetadata();
    video.onplaying();
    video.paused = false;
    if (!nearEnd) return;
    video.currentTime = 1139.9;
    video.ontimeupdate();
    assert.equal(next.hidden, true);
    video.currentTime = 1140;
    video.ontimeupdate();
  };
  const controls = element("player-controls"), playerPanel = element("player");
  await openEpisode(true);
  assert.equal(next.textContent, "Next Episode: S2 E1");
  assert.equal(document.activeElement, next, "The offer is selected so OK plays it");
  assert.equal(next.classList.contains("counting-down"), true);
  controls.classList.add("controls-hidden");
  playerPanel.onfocusin({ target: next });
  assert.equal(controls.classList.contains("controls-hidden"), true, "Selecting the offer does not bring up the overlay");
  playerPanel.onfocusin({ target: element("player-toggle") });
  assert.equal(controls.classList.contains("controls-hidden"), false, "Other controls still bring it up");
  relaunched.keydown({ keyCode: 65 });
  assert.equal(next.classList.contains("counting-down"), false);
  assert.equal(next.textContent, "Next Episode: S2 E1");
  assert.equal(advanced, 0);
  video.currentTime = 1200;
  video.ended = true;
  video.onended();
  assert.equal(advanced, 0, "Cancelled autoplay does not advance at the end");
  controls.classList.add("controls-hidden");
  relaunched.keydown({ keyCode: 13, target: next, preventDefault() {} });
  assert.equal(advanced, 1, "OK on the selected offer plays the next episode");
  assert.equal(controls.classList.contains("controls-hidden"), true, "without showing the overlay");
  next.onclick();
  assert.equal(advanced, 1);

  await openEpisode(true, false);
  controls.classList.remove("controls-hidden");
  element("player-timeline").focus();
  video.currentTime = 1140;
  video.ontimeupdate();
  assert.equal(next.hidden, false);
  assert.equal(document.activeElement, element("player-timeline"), "The offer does not pull focus from a control the viewer is using");
  [...timers.values()].filter(timer => timer.ms === 3500).at(-1).fn();
  assert.equal(controls.classList.contains("controls-hidden"), true);
  assert.equal(document.activeElement, next, "When the overlay fades, the offer becomes the selection");
  next.onclick();
  assert.equal(advanced, 2);

  await openEpisode(false);
  assert.equal(next.textContent, "Next Episode: S2 E1");
  assert.equal(next.classList.contains("counting-down"), false);
  next.onclick();
  assert.equal(advanced, 3);

  await openEpisode(undefined);
  video.currentTime = 1195;
  video.ontimeupdate();
  assert.equal(next.classList.contains("counting-down"), true);
  assert.equal(advanced, 3, "The next episode waits for playback to end");
  video.paused = true;
  video.onpause();
  assert.equal(advanced, 3);
  video.paused = false;
  video.onplaying();
  assert.equal(next.hidden, false, "Buffer recovery keeps the prompt visible");
  video.currentTime = 1200;
  video.ended = true;
  video.onended();
  assert.equal(advanced, 4);
  element("player-close").onclick();
  assert.equal(next.hidden, true);

  reviewedCredits = true;
  await openEpisode(true, false);
  video.currentTime = 1015; video.ontimeupdate();
  assert.equal(next.hidden, true, "A credits marker does not show the button early");
  assert.equal(advanced, 4);
  video.currentTime = 1140; video.ontimeupdate();
  assert.equal(next.hidden, false);
  assert.equal(next.classList.contains("counting-down"), true);
  video.currentTime = 1199.9; video.ontimeupdate();
  assert.equal(advanced, 4);
  video.currentTime = 1200; video.ended = true; video.onended(); video.onended();
  assert.equal(advanced, 5, "Advanced exactly once at natural end");
  element("player-close").onclick();

  reviewedCredits = false;
  communityResult = { status: "version-mismatch" };
  video.duration = 1150;
  await openEpisode(true, false);
  assert.equal(calls.filter(call => call.op === "community-intro").at(-1).query.durationMs, 1150000, "Lookup starts from metadata before time updates");
  video.currentTime = 25;
  assert.equal(skipIntro.hidden, true);
  video.duration = 1200;
  communityResult = { status: "matched", intro: { startSeconds: 20, endSeconds: 40, durationSeconds: 1200 } };
  video.ondurationchange();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(call => call.op === "community-intro").at(-1).query.durationMs, 1200000);
  assert.equal(skipIntro.hidden, false, "A matched community intro powers the manual TV action");
  skipIntro.onclick();
  assert.equal(video.currentTime, 38);
  assert.equal(next.hidden, true, "Community results leave the credits workflow alone");
  communityResult = { status: "no-data" };
  video.currentTime = 25;
  video.duration = 1200.4;
  video.ondurationchange();
  assert.equal(skipIntro.hidden, true, "A runtime correction immediately invalidates the previous response");
  element("player-close").onclick();
});

test("TV search Up from the top result row visits public playlists before Back", async () => {
  const source = await readFile(new URL("../installer/webos/standalone/launcher.js", import.meta.url), "utf8");
  const gridUp = source.slice(source.indexOf("if (grid && (code === 38 || code === 40))"), source.indexOf("if (code === 37) nextColumn = column - 1;"));
  assert.ok(gridUp.length > 0, "grid vertical navigation block is present");
  // Leaving the grid upward must fall through to the nearest non-empty row (playlists, then Back).
  assert.doesNotMatch(gridUp, /focus\(searchBack\)/);
  assert.match(source, /for \(var index = row \+ step; index > 0 && index < rows\.length; index \+= step\)/);
  assert.match(source, /setRow\(2, playlists\.map/);
});

test("TV watchlist uses full, uncropped poster artwork like search and playlists", async () => {
  const launcher = await (await import("node:fs/promises")).readFile(new URL("../installer/webos/standalone/launcher.js", import.meta.url), "utf8");
  assert.ok(launcher.includes('if (view === "search" || view === "playlists" || view === "watchlist") artClass += " full-poster";'));
});

test("TV title details use the desktop/iOS control styles", async () => {
  const { readFile } = await import("node:fs/promises");
  const dir = new URL("../installer/webos/standalone/", import.meta.url);
  const [html, css, js] = await Promise.all(["index.html", "launcher.css", "launcher.js"].map(name => readFile(new URL(name, dir), "utf8")));
  assert.match(html, /<path d="m8 5 12 7-12 7Z"\/><\/svg><span id="watch-label">Play<\/span><\/a>/);
  assert.ok(js.includes('if (button === watch) watchLabel.textContent = /^Continue/.test(label) ? "Resume" : "Play";'));
  assert.ok(js.includes('action.setAttribute("aria-pressed", String(Boolean(episode.watched)));'));
  assert.ok(js.includes("setSeasonMarkLabel(data.seasonWatched);"));
  assert.match(css, /#detail #watch\.title-icon-action \{[^}]*text-transform: uppercase;/);
  assert.match(css, /#detail #save-title\.title-icon-action\[aria-pressed="true"\] \{ color: #ffd66b; \}/);
  assert.match(css, /\.episode-watch-action\[aria-pressed="true"\], #season-mark\.is-watched \{ border-color: #83d5aa; color: #83d5aa; \}/);
  // TV engines: the restyle adds no animations.
  const block = css.slice(css.indexOf("/* Title details: the same controls"));
  assert.doesNotMatch(block.replace(/\/\*[\s\S]*?\*\//g, ""), /animation|transition/);
});

test("TV buttons share the desktop/iOS style everywhere, including the season menu", async () => {
  const { readFile } = await import("node:fs/promises");
  const dir = new URL("../installer/webos/standalone/", import.meta.url);
  const css = await readFile(new URL("launcher.css", dir), "utf8"), pairing = await readFile(new URL("pairing.css", dir), "utf8");
  assert.match(css, /button, a, select \{[^}]*background: #171a2c; border: 1px solid rgba\(154,165,240,\.28\); border-radius: 8px;/);
  assert.doesNotMatch(css, /#222b40|#777797|#414d65 *}/, "old button colours are gone");
  assert.doesNotMatch(css.replace(/\.player-actions button \{[^}]*\}|#player-timeline[^{]*\{[^}]*\}/g, ""), /border-radius: 999px/, "no pill buttons outside the player");
  assert.match(css, /#season-options button \{[^}]*border: 0; border-radius: 6px; background: transparent;/);
  assert.match(pairing, /\.tv-pairing button \{[^}]*border-radius: 8px; background: #171a2c;/);
});

test("closing a title reloads Continue Watching after its progress saves land (issue #25)", async () => {
  const source = (await readFile(new URL("../installer/webos/standalone/launcher.js", import.meta.url), "utf8")).split(String.fromCharCode(13)).join("");
  assert.match(source.slice(source.indexOf("function closeTitle()"), source.indexOf("back.onclick = closeTitle;")), /focus\(returnFocus\);\s*refreshContinueRail\(\);/);
  for (const hook of ["}, function (context) {\n    continueStale = true;", "completionSaved) {\n    continueStale = true;", 'if (action === "watched") continueStale = true;']) {
    assert.ok(source.includes(hook), hook);
  }
  const start = source.indexOf("  var continueStale = false;");
  const body = source.slice(start, source.indexOf("  back.onclick = closeTitle;", start));
  const order = [];
  let release;
  const card = (tvdbId) => ({ mediaItem: { tvdbId, mediaType: "series" } });
  const rail = { textContent: "x", contains: button => context.rows[2].includes(button) };
  const context = {
    session: {}, view: "home", genre: null, generation: 4, requestController: { signal: { aborted: false } },
    detail: { open: false }, rows: [], document: {},
    player: { whenSaved: () => new Promise(resolve => { order.push("saving"); release = resolve; }) },
    retryTvProgress: () => { order.push("outbox"); },
    authorized: async (path) => { order.push(path); return { rails: [{ id: "continue", items: [{ tvdbId: 9 }, { tvdbId: 7 }] }] }; },
    clearTimeout() {}, firstContent: () => null,
    slots: [{ rail, section: { hidden: false } }],
    renderRail(index, items) { order.push("render"); context.rows[index + 2] = items.map(item => card(item.tvdbId)); },
    focus(button) { context.focused = button; },
  };
  const old = card(7);
  context.rows[2] = [card(5), old];
  context.document.activeElement = old;
  vm.runInNewContext(body + "\nthis.refresh = refreshContinueRail; this.markStale = function () { continueStale = true; };", context);
  context.refresh();
  assert.deepEqual(order, [], "nothing to reload before any playback");
  context.markStale();
  context.refresh();
  context.refresh();
  assert.deepEqual(order, ["saving"], "waits for the exit save; reloads once");
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ["saving", "outbox", "continue&view=home&layout=sidebar&genre=&offset=0&q=", "render"]);
  assert.equal(context.focused, context.rows[2][1], "focus stays on the same title after it moves");
  assert.equal(rail.textContent, "");
});

test("TV home shows the Watchlist under Continue Watching and refreshes it after a change (issue #44)", async () => {
  const source = (await readFile(new URL("../installer/webos/standalone/launcher.js", import.meta.url), "utf8")).split(String.fromCharCode(13)).join("");
  assert.match(source, /view === "home" \? \["continue", "watchlist", "discovery"\]/);
  assert.match(source, /var railNames = \["Continue Watching", "My Watchlist",/);
  assert.match(source.slice(source.indexOf("saveTitle.onclick"), source.indexOf("markTitle.onclick")), /saved = !saved;\s*watchlistStale = true;/);
  assert.match(source.slice(source.indexOf("function closeTitle()"), source.indexOf("back.onclick = closeTitle;")), /refreshContinueRail\(\);\s*refreshWatchlistRail\(\);/);
  const start = source.indexOf("  var continueStale = false;");
  const body = source.slice(start, source.indexOf("  back.onclick = closeTitle;", start));
  const order = [];
  const card = (tvdbId) => ({ mediaItem: { tvdbId, mediaType: "movie" } });
  const rail = { textContent: "x", contains: button => context.rows[3].includes(button) };
  const context = {
    session: {}, view: "home", genre: null, generation: 2, requestController: { signal: { aborted: false } },
    detail: { open: false }, rows: [], document: {},
    authorized: async (path) => { order.push(path); return { rails: [{ id: "watchlist", items: [{ tvdbId: 3 }] }] }; },
    clearTimeout() {}, firstContent: () => "first",
    slots: [null, { rail, section: { hidden: false } }],
    renderRail(index, items) { order.push("render:" + index); context.rows[index + 2] = items.map(item => card(item.tvdbId)); },
    focus(button) { context.focused = button; },
  };
  const removed = card(8);
  context.rows[3] = [card(3), removed];
  context.document.activeElement = removed;
  vm.runInNewContext(body + "\nthis.refresh = refreshWatchlistRail; this.markStale = function () { watchlistStale = true; };", context);
  context.refresh();
  assert.deepEqual(order, [], "no reload until the watchlist changes");
  context.markStale();
  context.refresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ["watchlist&view=home&layout=sidebar&genre=&offset=0&q=", "render:1"]);
  assert.equal(context.focused, context.rows[3][0], "focus falls back to the nearest card when its title left the watchlist");
});

test("TV player overlay matches the web design: toolbar, panels, speed and aspect ratio", async () => {
  const dir = new URL("../installer/webos/standalone/", import.meta.url);
  const html = await readFile(new URL("index.html", dir), "utf8");
  const player = await readFile(new URL("player.js", dir), "utf8");
  const css = await readFile(new URL("launcher.css", dir), "utf8");
  const toolbar = html.slice(html.indexOf('class="player-toolbar"'), html.indexOf('id="player-menu"'));
  for (const label of ["Subtitles", "Settings", "Try New Version"]) assert.ok(toolbar.includes(`<span>${label}</span>`), label);
  for (const id of ["player-remaining", "player-buffered", "player-media", "player-subs-off", "player-subs-on", "player-speed-row", "player-fit-row", "player-info-row", "player-page-speed", "player-page-fit"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.equal((html.match(/data-rate="/g) || []).length, 6);
  assert.equal((html.match(/data-fit="/g) || []).length, 3);
  assert.match(player, /video\.playbackRate = playbackRate/);
  assert.match(player, /video\.style\.objectFit = fit/);
  assert.match(player, /menuPage !== "main"\) showPage\("main"\);\s*else if \(isBack\(code\)\) setPanel\(null\);/, "Back leaves a sub-page before closing the panel");
  // Chromium 68 (webOS 5): no flex gap, inset or :has in the player rules.
  const block = css.slice(css.indexOf("/* Player overlay (2026-11-30)"), css.indexOf("#player-info {"));
  assert.doesNotMatch(block, /(^|[;{\s])gap:|[;{\s]inset:|:has\(/);
});