import assert from "node:assert/strict";
import test from "node:test";
import { transportStreamCodecs, verifyProviderHlsOutput } from "../modules/torbox/provider-output.ts";

import { streamFixture } from "./fixtures/provider-ts.mjs";

const url = new URL("https://flux.tb-cdn.io/stream/playlist.m3u8?token=private");
const playlist = "#EXTM3U\n#EXTINF:5,\nsegment.ts?token=private\n#EXT-X-ENDLIST\n";

test("bounded TS inspection distinguishes output H.264 from unchanged HEVC and unsupported audio", () => {
  assert.deepEqual(transportStreamCodecs(streamFixture()), { video: "h264", audio: "aac" });
  assert.deepEqual(transportStreamCodecs(streamFixture(0x24)), { video: "hevc", audio: "aac" });
  assert.equal(transportStreamCodecs(streamFixture(0x1b, 0x81)), null);
  assert.equal(transportStreamCodecs(streamFixture(0x1b, 0x06)), null);
  assert.equal(transportStreamCodecs(new Uint8Array(300)), null);
  assert.equal(transportStreamCodecs(streamFixture().slice(0, 200)), null);
});

test("verification reads a bounded CDN prefix without account authorization and cancels remaining bytes", async () => {
  const calls = []; let cancelled = false;
  const output = await verifyProviderHlsOutput(url, async (target, init) => {
    calls.push(target); assert.equal(init.redirect, "manual");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    if (calls.length === 1) return new Response(playlist + "#EXTINF:5,\nsegment.ts\n".repeat(4000));
    assert.equal(init.headers.range, "bytes=0-65535");
    return new Response(new ReadableStream({ start(controller) {
      const bytes = new Uint8Array(65536); bytes.set(streamFixture()); controller.enqueue(bytes);
    }, cancel() { cancelled = true; } }));
  });
  assert.deepEqual(output, { videoCodec: "h264", audioCodec: "aac" });
  assert.equal(calls.length, 2); assert.equal(cancelled, true);
});

test("verification refuses unsupported outputs, playlist variants, encrypted streams and foreign URLs", async () => {
  for (const text of ["#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nchild.m3u8", "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128\nsegment.ts", "#EXTM3U\n#EXT-X-MAP:URI=init.mp4\nsegment.m4s", "#EXTM3U\nhttps://evil.test/segment.ts", "#EXTM3U\nhttp://flux.tb-cdn.io/segment.ts"]) {
    let calls = 0;
    await assert.rejects(verifyProviderHlsOutput(url, async () => { calls++; return new Response(text); }), error => error.status === 409);
    assert.equal(calls, 1);
  }
  await assert.rejects(verifyProviderHlsOutput(url, async target => new Response(target.pathname.endsWith("m3u8") ? playlist : streamFixture(0x24))), error => error.status === 409);
  await assert.rejects(verifyProviderHlsOutput(url, async () => new Response("#EXTM3U\n" + "x".repeat(32768))), error => error.status === 503);
});

test("temporary CDN failures and rate limits remain retryable instead of incompatibility", async () => {
  for (const status of [302, 404, 429, 503]) {
    await assert.rejects(verifyProviderHlsOutput(url, async () => new Response(null, { status, headers: {"retry-after":"77"} })), error => error.status === (status === 429 ? 429 : 503) && error.code === "torbox_output_unavailable" && (status !== 429 || error.retryAfter === 77));
  }
});
