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
  for (let index = 0; index < 150; index++) logger.record("waiting"); logger.dispose();
  assert.equal(sent.flatMap((batch) => batch.events).length, 100);
  assert.ok(sent.every((batch) => batch.events.length <= 8));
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
