import assert from "node:assert/strict";
import test from "node:test";
import { mediaDiagnosticSnapshot, installPlaybackDiagnostics } from "../app/watch/diagnostics.ts";
import { validatePlaybackDiagnostics } from "../modules/playback/client-diagnostics.ts";

class Media extends EventTarget {
  currentTime = 0; duration = Infinity; readyState = 1; networkState = 2;
  paused = false; ended = false; seeking = false; error = null;
  videoWidth = 1920; videoHeight = 1080;
  currentSrc = "https://private.test/master.m3u8?token=secret";
  buffered = { length: 1, start: () => 0, end: () => 6 };
  getVideoPlaybackQuality() { return { totalVideoFrames: 0, droppedVideoFrames: 7 }; }
}

test("buffer snapshots capture useful media facts without signed URLs or browser messages", () => {
  const media = new Media(); media.error = { code: 3, message: "https://private.test/?token=secret" };
  const snapshot = mediaDiagnosticSnapshot(media);
  assert.equal(snapshot.errorCode, 3); assert.equal(snapshot.duration, null);
  assert.deepEqual(snapshot.buffered, [[0, 6]]); assert.equal(snapshot.decodedFrames, 0);
  assert.equal(snapshot.droppedFrames, 7);
  assert.equal(snapshot.delivery, "native-hls"); assert.doesNotMatch(JSON.stringify(snapshot), /secret|private\.test/);
});

test("stalled playback is batched, records no-progress and flushes on disposal", (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] }); const sent = []; const media = new Media();
  const logger = installPlaybackDiagnostics(media, "session_fixture", async (_url, init) => { sent.push(JSON.parse(init.body)); return new Response(); });
  media.dispatchEvent(new Event("waiting"));
  assert.equal(sent.length, 0); context.mock.timers.tick(10_000); logger.dispose();
  assert.ok(sent.flatMap((batch) => batch.events).some((event) => event.event === "no-progress"));
  assert.ok(sent.flatMap((batch) => batch.events).some((event) => event.event === "waiting"));
  assert.doesNotMatch(JSON.stringify(sent), /secret|private\.test/);
  const before = sent.length; media.dispatchEvent(new Event("error")); context.mock.timers.tick(20_000);
  assert.equal(sent.length, before);
});

test("client event budgets bound noisy error loops and keep batches small", (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] }); const sent = [];
  const logger = installPlaybackDiagnostics(new Media(), "session_fixture", async (_url, init) => { sent.push(JSON.parse(init.body)); return new Response(); });
  for (let index = 0; index < 250; index++) logger.record("waiting"); logger.dispose();
  assert.equal(sent.flatMap((batch) => batch.events).length, 180);
  assert.ok(sent.every((batch) => batch.events.length <= 8));
});

test("first presented frame is batched and pending callbacks are canceled on disposal", () => {
  const media = new Media(), sent = [];
  let present, canceled;
  media.requestVideoFrameCallback = callback => { present = callback; return 7; };
  media.cancelVideoFrameCallback = id => { canceled = id; };
  const send = async (_url, init) => {
    sent.push(...validatePlaybackDiagnostics(JSON.parse(init.body)));
    return new Response();
  };
  const first = installPlaybackDiagnostics(media, "session_first", send);
  present(); first.dispose();
  assert.equal(sent.filter(entry => entry.event === "first-frame").length, 1);
  assert.equal(canceled, undefined);
  installPlaybackDiagnostics(media, "session_second", send).dispose();
  assert.equal(canceled, 7);
});

test("intro diagnostics report each status once and allow only known status values", (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const sent = [];
  const logger = installPlaybackDiagnostics(new Media(), "session_fixture", async (_url, init) => {
    sent.push(...validatePlaybackDiagnostics(JSON.parse(init.body)));
    return new Response();
  });
  for (const introStatus of ["before-intro", "shown", "after-intro", "shown"]) {
    logger.record("intro-button", { introStatus, hasIntroMarker: true });
  }
  logger.dispose();
  const entries = sent.filter(entry => entry.event === "intro-button");
  assert.deepEqual(entries.map(entry => entry.detail.introStatus), ["before-intro", "shown", "after-intro"]);
  assert.ok(entries.every(entry => entry.detail.hasIntroMarker));
  const [missing, unexpected] = validatePlaybackDiagnostics({ events: [
    { event: "intro-button", introStatus: "no-marker", hasIntroMarker: false },
    { event: "intro-button", introStatus: "unexpected-private-value", hasIntroMarker: "true" },
  ] });
  assert.deepEqual(missing.detail, { introStatus: "no-marker", hasIntroMarker: false });
  assert.deepEqual(unexpected.detail, {});
  const [lookup, invalidLookup] = validatePlaybackDiagnostics({ events: [
    { event: "intro-provider", markerLookup: "version-mismatch", sourceUrl: "private" },
    { event: "intro-provider", markerLookup: "unexpected-private-value" },
  ] });
  assert.deepEqual(lookup.detail, { markerLookup: "version-mismatch" });
  assert.deepEqual(invalidLookup.detail, {});
});

test("progressing or paused media does not generate repeated stall samples", (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] }); const sent = []; const media = new Media(); media.readyState = 4;
  const logger = installPlaybackDiagnostics(media, "session_fixture", async (_url, init) => { sent.push(JSON.parse(init.body)); return new Response(); });
  media.currentTime = 10; context.mock.timers.tick(10_000); media.paused = true; context.mock.timers.tick(20_000); logger.dispose();
  assert.deepEqual(sent.flatMap((batch) => batch.events).map((event) => event.event), ["attached","frame-sample"]);
  const sample=sent.flatMap(batch=>batch.events).find(event=>event.event==="frame-sample");
  assert.equal(sample.droppedFrames,7);
  assert.equal(validatePlaybackDiagnostics({events:[sample]})[0].detail.droppedFrames,7);
});

test("server validation drops unknown sensitive fields and rejects invalid batches", () => {
  const events = validatePlaybackDiagnostics({ events: [{ event: "waiting", position: 3, readyState: 1, token: "secret", sourceUrl: "https://private.test", errorMessage: "secret", hlsDetails: "https://private.test", buffered: [[0, 6], [9, 3], [0, Infinity]], nested: { token: "secret" } }] });
  assert.deepEqual(events, [{ event: "waiting", detail: { position: 3, readyState: 1, buffered: [[0, 6]] } }]);
  for (const input of [null, { events: [] }, { events: Array.from({ length: 9 }, () => ({ event: "waiting" })) }, { events: [{ event: "arbitrary" }] }]) assert.throws(() => validatePlaybackDiagnostics(input));
});


test("TV diagnostics distinguish decoded frame size from the rendered surface and viewport", () => {
  const media = new Media();
  media.getBoundingClientRect = () => ({ width: 640, height: 360, x: -10, y: 0 });
  media.ownerDocument = { defaultView: { innerWidth: 1920, innerHeight: 1080 }, fullscreenElement: media };
  const snapshot = mediaDiagnosticSnapshot(media);
  const detail = validatePlaybackDiagnostics({ events: [{ ...snapshot, event: "frame-sample" }] })[0].detail;
  assert.equal(detail.videoWidth, 1920);
  assert.equal(detail.renderedWidth, 640); assert.equal(detail.renderedHeight, 360);
  assert.equal(detail.viewportWidth, 1920); assert.equal(detail.viewportHeight, 1080);
  assert.equal(detail.fullscreen, true);
  assert.equal(detail.x, undefined);
  media.getBoundingClientRect = () => ({ width: 0, height: 0 });
  assert.equal(mediaDiagnosticSnapshot(media).renderedHeight, 0);
  media.getBoundingClientRect = () => { throw new Error("unavailable"); };
  assert.equal(mediaDiagnosticSnapshot(media).renderedHeight, undefined);
});

test("geometry telemetry rejects non-finite or out-of-range values", () => {
  const [result] = validatePlaybackDiagnostics({ events: [{ event: "attached", renderedWidth: -1, renderedHeight: Infinity, viewportWidth: 1e13, viewportHeight: 1080, fullscreen: "true" }] });
  assert.deepEqual(result.detail, { viewportHeight: 1080 });
});


test("ordinary diagnostic uploads do not require legacy keepalive support",context=>{
  context.mock.timers.enable({apis:["setInterval"]});const sent=[];const previous=globalThis.Request;
  globalThis.Request=class LegacyRequest {};
  try {
    const media=new Media();const logger=installPlaybackDiagnostics(media,"session_fixture",async(_url,init)=>{sent.push(init);return new Response();});
    context.mock.timers.tick(5000);logger.record("link-prepared");logger.dispose();
    assert.equal(sent.length,2);assert.ok(sent.every(init=>!("keepalive" in init)));
  }finally{globalThis.Request=previous;}
});

test("two-hour playback keeps telemetry headroom for late stalls and renewal decisions",context=>{
  context.mock.timers.enable({apis:["setInterval"]});const sent=[];const media=new Media();media.readyState=4;
  const logger=installPlaybackDiagnostics(media,"session_fixture",async(_url,init)=>{sent.push(...JSON.parse(init.body).events);return new Response();});
  for(let second=10;second<=7200;second+=10){media.currentTime=second;context.mock.timers.tick(10000);if(second%600===0)logger.record("link-prepared");}
  logger.record("waiting");logger.record("link-activated");logger.dispose();
  assert.ok(sent.length<180);assert.ok(sent.some(event=>event.event==="waiting"&&event.elapsedMs>=0));
  assert.equal(sent.at(-1).event,"link-activated");assert.equal(sent.filter(event=>event.event==="frame-sample").length,60);
  assert.deepEqual(validatePlaybackDiagnostics({events:[{event:"link-refresh-start",required:false,sourceUrl:"private"}]}),[{event:"link-refresh-start",detail:{required:false}}]);
});

test("the server accepts every diagnostic event the web player records", async () => {
  const { readFileSync } = await import("node:fs");
  const names = new Set();
  for (const file of ["../app/watch/player.tsx", "../app/watch/diagnostics.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const match of source.matchAll(/(?:reportDiagnostic\.current|diagnostics\.record|\brecord)\(\s*"([a-z-]+)"/g)) names.add(match[1]);
  }
  for (const name of ["link-warmup", "slow-start-wait"]) assert.ok(names.has(name), `${name} is recorded by the player`);
  for (const name of names) assert.doesNotThrow(() => validatePlaybackDiagnostics({ events: [{ event: name }] }), name);
});

test("warm-up diagnostics keep only the timing and a known outcome", () => {
  const [row] = validatePlaybackDiagnostics({ events: [{ event: "link-warmup", outcome: "ready", warmupMs: 128_000, url: "https://cdn.test/?token=secret" }] });
  assert.deepEqual(row, { event: "link-warmup", detail: { warmupMs: 128_000, outcome: "ready" } });
  assert.equal(validatePlaybackDiagnostics({ events: [{ event: "link-warmup", outcome: "https://cdn.test" }] })[0].detail.outcome, undefined);
});
