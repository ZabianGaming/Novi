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

test("web sources refuse provider conversion before contacting TorBox", async () => {
  const previous = process.env.TORBOX_API_KEY; process.env.TORBOX_API_KEY = "guard-test-key";
  try {
    await assert.rejects(getGuardedTorBoxSource(1, 0, { kind: "web", providerStreaming: true }), (error) => error.status === 409 && error.code === "torbox_web_conversion_unsupported");
  } finally { if (previous === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previous; }
});
