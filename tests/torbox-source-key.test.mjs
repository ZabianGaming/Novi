import assert from "node:assert/strict";
import test from "node:test";
import { parseTorBoxSourceKey, torBoxSourceKey } from "../modules/torbox/source-key.ts";
import { getGuardedTorBoxSource } from "../modules/torbox/stream-guard.ts";

test("existing torrent keys keep parsing as torrents", () => {
  assert.deepEqual(parseTorBoxSourceKey("123:4"), { kind: "torrent", id: 123, fileId: 4 });
  assert.equal(torBoxSourceKey({ kind: "torrent", id: 123, fileId: 4 }), "123:4");
});

test("web keys carry their kind", () => {
  assert.deepEqual(parseTorBoxSourceKey("web:2225818:0"), { kind: "web", id: 2225818, fileId: 0 });
  assert.equal(torBoxSourceKey({ kind: "web", id: 2225818, fileId: 0 }), "web:2225818:0");
});

test("malformed keys are rejected", () => {
  for (const key of ["web:0:1", "0:1", "web:1", "1:2:3", "x:1:2", "web:1:-1", "", "web:99999999999999999999:0"]) assert.equal(parseTorBoxSourceKey(key), null, key);
});

test("web sources can use TorBox conversion (AV1 files on phones need it)", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "guard-test-key";
  const originalFetch = globalThis.fetch; const types = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/webdl/mylist")) return Response.json({ success: true, data: { id: 7, name: "Clip", download_finished: true, airlocked: true, files: [{ id: 0, short_name: "Clip.webm", mimetype: "video/webm", size: 5 }] } });
    if (url.pathname.endsWith("/stream/createstream")) { types.push(url.searchParams.get("type")); return Response.json({ success: true, data: { id: 7, file_id: 0, hls_url: "https://flux-1.wnam.tb-cdn.io/s/playlist.m3u8" } }); }
    throw new Error("unexpected " + url.pathname);
  };
  try {
    const source = await getGuardedTorBoxSource(7, 0, { kind: "web", providerStreaming: true, consumer: "web-conversion-test" });
    assert.match(source.url.href, /playlist\.m3u8$/);
    assert.deepEqual(types, ["webdownload"]);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous;
  }
});
