import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSingleByteRange } from "../modules/playback/range.ts";
import { authenticatedSessionHlsResponse } from "../modules/playback/hls-response.ts";

test("single byte ranges cover prefix suffix and open-ended requests", () => {
  assert.equal(parseSingleByteRange(null, 100), null);
  assert.deepEqual(parseSingleByteRange("bytes=0-9", 100), { offset: 0, length: 10 });
  assert.deepEqual(parseSingleByteRange("bytes=90-", 100), { offset: 90, length: 10 });
  assert.deepEqual(parseSingleByteRange("bytes=-10", 100), { offset: 90, length: 10 });
  assert.deepEqual(parseSingleByteRange("bytes=90-200", 100), { offset: 90, length: 10 });
});

test("invalid and unsatisfiable byte ranges are rejected", () => {
  for (const value of ["bytes=100-101", "bytes=8-4", "bytes=", "bytes=0-1,4-5", "items=0-1", "bytes=-0"]) assert.equal(parseSingleByteRange(value, 100), "unsatisfiable");
});

test("session HLS manifests retain authentication on child requests", async () => {
  const response = await authenticatedSessionHlsResponse(new Response("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\nsegment-00001.ts\n", { headers: { "content-type": "application/vnd.apple.mpegurl" } }), "signed token");
  const manifest = await response.text();
  assert.match(manifest, /URI="key\.bin\?token=signed%20token"/);
  assert.match(manifest, /segment-00001\.ts\?token=signed%20token/);
});
