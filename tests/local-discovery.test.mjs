import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";

const originalWorkerUrl = process.env.NOVI_MEDIA_WORKER_URL;
const originalWorkerToken = process.env.NOVI_MEDIA_WORKER_TOKEN;
const originalAuthDisabled = process.env.NOVI_AUTH_DISABLED_FOR_TESTS;
const originalFetch = globalThis.fetch;
const root = await mkdtemp(join(tmpdir(), "novi-local-discovery-"));
const database = createLocalD1(join(root, "novi.sqlite3"));

before(() => {
  process.env.NOVI_MEDIA_WORKER_URL = "http://127.0.0.1:3101";
  process.env.NOVI_MEDIA_WORKER_TOKEN = "fixture-media-token";
  process.env.NOVI_AUTH_DISABLED_FOR_TESTS = "1";
});

after(async () => {
  database.close();
  await rm(root, { recursive: true, force: true });
  globalThis.fetch = originalFetch;
  if (originalWorkerUrl === undefined) delete process.env.NOVI_MEDIA_WORKER_URL; else process.env.NOVI_MEDIA_WORKER_URL = originalWorkerUrl;
  if (originalWorkerToken === undefined) delete process.env.NOVI_MEDIA_WORKER_TOKEN; else process.env.NOVI_MEDIA_WORKER_TOKEN = originalWorkerToken;
  if (originalAuthDisabled === undefined) delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS; else process.env.NOVI_AUTH_DISABLED_FOR_TESTS = originalAuthDisabled;
});

test("verified pre-existing media is adopted into the normal local asset tables", async () => {
  const assetId = "77777777-7777-5777-8777-777777777777";
  const workerRequests = [];
  globalThis.fetch = async (input, init) => {
    workerRequests.push({ url: String(input), authorization: init?.headers?.authorization, body: init?.body ? JSON.parse(init.body) : null });
    if (String(input) === `http://127.0.0.1:3101/v1/import/jobs/${assetId}`) return Response.json({ id: assetId, state: "stored", probe: { streams: [] } });
    if (String(input) !== "http://127.0.0.1:3101/v1/library/discover") throw new Error(`External lookup should not run when local media is found: ${String(input)}`);
    return Response.json({ matches: [{
      id: assetId,
      relativePath: "Avengers Endgame (2019)/Avengers.Endgame.2019.2160p.mkv",
      fileName: "Avengers.Endgame.2019.2160p.mkv",
      size: 21_474_836_480,
      modifiedAt: "2026-08-25T00:00:00.000Z",
      seasonNumber: null,
      episodeNumber: null,
      absoluteEpisode: null,
      contentType: "video/x-matroska",
      probe: {
        duration: 10860,
        format: "matroska,webm",
        streams: [
          { index: 0, codecName: "hevc", codecType: "video", profile: "Main 10", channels: null, channelLayout: null, width: 3840, height: 2160 },
          { index: 1, codecName: "eac3", codecType: "audio", profile: null, channels: 6, channelLayout: "5.1", width: null, height: null },
        ],
      },
    }] });
  };

  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-discover-existing-local`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/v1/acquisition/watch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tvdbId: 1267, mediaType: "movie", title: "Avengers: Endgame", year: "2019", scope: "title", query: "Avengers Endgame 2019" }),
  }), { DB: database, ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });

  const playback = await response.json();
  assert.equal(response.status, 200, `${JSON.stringify(playback)}; worker requests: ${JSON.stringify(workerRequests)}`);
  assert.equal(playback.streamHref, `/watch/local/${assetId}`);
  assert.match(playback.detail, /Novi library/);
  assert.deepEqual(workerRequests, [
    { url: "http://127.0.0.1:3101/v1/library/discover", authorization: "Bearer fixture-media-token", body: { tvdbId: 1267, mediaType: "movie", title: "Avengers: Endgame", year: "2019", season: null, episode: null, absoluteEpisode: null, base: "", cachedOnly: true } },
    { url: `http://127.0.0.1:3101/v1/import/jobs/${assetId}`, authorization: "Bearer fixture-media-token", body: null },
  ]);
  const asset = await database.prepare("SELECT tvdb_id, media_type, state, container, duration FROM media_assets WHERE id = ?").bind(assetId).first();
  assert.deepEqual(asset, { tvdb_id: 1267, media_type: "movie", state: "stored", container: "matroska,webm", duration: 10860 });
  const file = await database.prepare("SELECT storage_kind, storage_key, file_name, size, media_type FROM media_files WHERE asset_id = ?").bind(assetId).first();
  assert.deepEqual(file, { storage_kind: "local", storage_key: "Avengers Endgame (2019)/Avengers.Endgame.2019.2160p.mkv", file_name: "Avengers.Endgame.2019.2160p.mkv", size: 21_474_836_480, media_type: "video/x-matroska" });
  const streams = await database.prepare("SELECT codec_type, codec_name, width, height, channels FROM media_streams WHERE asset_id = ? ORDER BY stream_index").bind(assetId).all();
  assert.equal(streams.results.length, 2);
  assert.deepEqual(streams.results[0], { codec_type: "video", codec_name: "hevc", width: 3840, height: 2160, channels: null });
  assert.deepEqual(streams.results[1], { codec_type: "audio", codec_name: "eac3", width: null, height: null, channels: 6 });
});
