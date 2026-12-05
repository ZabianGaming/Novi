import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";

const received = [];
let mediaWorker;

before(async () => {
  mediaWorker = createServer((request, response) => { received.push({ method: request.method, path: request.url }); response.writeHead(204).end(); });
  mediaWorker.listen(0, "127.0.0.1");
  await once(mediaWorker, "listening");
  process.env.NOVI_MEDIA_WORKER_URL = `http://127.0.0.1:${mediaWorker.address().port}`;
  process.env.NOVI_MEDIA_WORKER_TOKEN = "local-development";
});

after(() => { mediaWorker.close(); mediaWorker.closeAllConnections(); });

test("closing a provider stream releases its encoder", async () => {
  received.length = 0;

  const response = await request("/api/v1/playback/torbox/81320661/2", "DELETE");

  assert.equal(response.status, 204);
  assert.deepEqual(received, [{ method: "DELETE", path: "/v1/remote-playback/81320661/2" }]);
});

test("closing a local asset stream releases its encoder", async () => {
  received.length = 0;

  const response = await request("/api/v1/playback/assets/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", "DELETE");

  assert.equal(response.status, 204);
  assert.deepEqual(received, [{ method: "DELETE", path: "/v1/playback/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee" }]);
});

test("a malformed stop request never reaches the media worker", async () => {
  received.length = 0;

  const response = await request("/api/v1/playback/torbox/not-a-torrent/2", "DELETE");

  assert.equal(response.status, 400);
  assert.deepEqual(received, []);
});

async function request(path, method) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${path}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(new Request(`http://localhost${path}`, { method }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
}
