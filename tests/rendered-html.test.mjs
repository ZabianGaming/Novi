import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";

async function request(path = "/", accept = "text/html", bindings = {}) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${path}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${path}`, { headers: { accept } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) }, ...bindings },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("renders an honest TheTVDB setup state without sample catalog content", async () => {
  const response = await request();
  assert.equal(response.status, 200);
  const html = await response.text();

  assert.match(html, /<title>Novi — Your media, beautifully unified<\/title>/i);
  assert.match(html, /Connect TheTVDB to begin browsing\./);
  assert.match(html, /Get a TheTVDB API key/);
  assert.match(html, /Metadata provided by TheTVDB/);
  assert.match(html, /Novi only displays real metadata/);
  assert.doesNotMatch(html, /The Last Horizon|Signal Lost|Recently added|Continue watching/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
});

test("publishes enabled modules through the capability contract", async () => {
  const response = await request("/api/v1/capabilities", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.equal(body.apiVersion, "v1");
  assert.deepEqual(body.modules.map((module) => module.moduleId), ["core", "web-shell", "metadata-tvdb", "search-indexers", "acquisition-torbox"]);
  assert.ok(body.modules.every((module) => module.state !== "disabled"));
  assert.ok(body.modules[0].featureFlags.includes("core.capabilities"));
  assert.equal(body.modules[2].state, "degraded");
  assert.equal(body.modules[3].state, "degraded");
  assert.equal(body.modules[4].state, "degraded");
});

test("reports TVDB configuration without leaking secret fields", async () => {
  const response = await request("/api/v1/metadata/tvdb/health", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.deepEqual(body, { provider: "thetvdb", apiVersion: "v4", state: "unconfigured" });
  assert.doesNotMatch(JSON.stringify(body), /key|pin|token/i);
});

test("rejects search cleanly while TVDB is unconfigured", async () => {
  const response = await request("/api/v1/metadata/tvdb/search?query=dark", "application/json");
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.status, 503);
  assert.equal(body.detail, "TheTVDB is not configured.");
});

test("rejects catalog discovery cleanly while TVDB is unconfigured", async () => {
  const response = await request("/api/v1/metadata/tvdb/discover", "application/json");
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.detail, "TheTVDB is not configured.");
  assert.doesNotMatch(JSON.stringify(body), /apiKey|subscriberPin|token/i);
});

test("renders catalog cards as direct title links", async () => {
  const previousKey = process.env.TVDB_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TVDB_API_KEY = "fixture-tvdb-secret";
  const currentYear = String(new Date().getUTCFullYear());
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith("/login")) return Response.json({ status: "success", data: { token: "fixture-token" } });
    if (url.includes("/series/filter")) return Response.json({ status: "success", data: [{ id: 101, name: "Fixture Series", image: "/fixture-series.jpg", year: currentYear, overview: "Series overview", score: 100 }] });
    if (url.includes("/movies/filter")) return Response.json({ status: "success", data: [{ id: 202, name: "Fixture Movie", image: "/fixture-movie.jpg", year: currentYear, overview: "Movie overview", score: 90 }] });
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const response = await request();
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /href="\/title\/series\/101"/);
    assert.match(html, /href="\/title\/movie\/202"/);
    assert.doesNotMatch(html, /fixture-tvdb-secret|fixture-token/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TVDB_API_KEY; else process.env.TVDB_API_KEY = previousKey;
  }
});

test("publishes safe built-in indexer definitions", async () => {
  const response = await request("/api/v1/indexers/definitions", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.data.map((definition) => definition.definitionId), [
    "1337x",
    "animetosho",
    "isohunt2",
    "limetorrents",
    "thepiratebay",
    "torrentdownloads",
    "torrentio",
    "generic-torznab",
    "generic-newznab",
    "prowlarr-torznab-proxy",
    "jackett-torznab-proxy",
    "nzbhydra-newznab-proxy",
    "cardigann-local-catalog",
  ]);
  assert.ok(body.data.every((definition) => !JSON.stringify(definition).match(/apiKey|baseUrl/i)));
  assert.equal(body.data.filter((definition) => definition.supportLevel === "catalog-only").length, 8);
  assert.deepEqual(body.data.filter((definition) => definition.defaultEnabled).map((definition) => definition.name), [
    "1337x", "AnimeTosho", "Isohunt2", "LimeTorrents", "ThePirateBay", "TorrentDownloads", "Torrentio",
  ]);
});

test("reports no configured indexers without leaking configuration fields", async () => {
  const response = await request("/api/v1/indexers/health", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, { state: "unconfigured", providers: [] });
  assert.doesNotMatch(JSON.stringify(body), /apiKey|secret|token/i);
});

test("requires an enabled provider before federated indexer search", async () => {
  const response = await request("/api/v1/indexers/search?query=example", "application/json");
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.detail, "No indexers are configured.");
});

test("rejects invalid TorBox magnets without returning sensitive input", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-invalid-magnet`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/v1/acquisition/torbox/downloads", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ magnet: "not-a-magnet" }),
  }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.detail, "Enter a valid BitTorrent magnet URI.");
  assert.doesNotMatch(JSON.stringify(body), /not-a-magnet|apiKey|token/i);
});

test("proxies byte ranges for a ready TorBox file without exposing its signed URL", async () => {
  const previousKey = process.env.TORBOX_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.TORBOX_API_KEY = "fixture-torbox-secret";
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.includes("/torrents/mylist?")) return Response.json({ success: true, data: [{ id: 99, name: "Fixture download", download_state: "cached", progress: 1, download_finished: true, cached: true, files: [{ id: 3, short_name: "fixture.mp4", size: 12, mimetype: "video/mp4" }] }] });
    if (url.includes("/torrents/requestdl?")) return Response.json({ success: true, data: "https://nexus-test.tb-cdn.io/opaque-signed-file" });
    if (url === "https://nexus-test.tb-cdn.io/opaque-signed-file") {
      assert.equal(new Headers(init.headers).get("range"), "bytes=0-4");
      return new Response("chunk", { status: 206, headers: { "content-type": "video/mp4", "content-range": "bytes 0-4/12", "content-length": "5", "accept-ranges": "bytes" } });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const workerUrl = new URL("../dist/server/index.js", import.meta.url);
    workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-torbox-stream`);
    const { default: worker } = await import(workerUrl.href);
    const response = await worker.fetch(new Request("http://localhost/api/v1/acquisition/torbox/streams/99/3", { headers: { range: "bytes=0-4" } }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("content-range"), "bytes 0-4/12");
    assert.equal(await response.text(), "chunk");
    assert.doesNotMatch(JSON.stringify([...response.headers]), /fixture-torbox-secret|opaque-signed-file/i);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = previousKey;
  }
});

test("normalizes a Torznab response without exposing its API key", async () => {
  let requestUrl = "";
  const server = createServer((incoming, outgoing) => {
    requestUrl = incoming.url ?? "";
    outgoing.writeHead(200, { "content-type": "application/rss+xml" });
    outgoing.end(`<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:torznab="http://torznab.com/schemas/2015/feed">
        <channel><item>
          <title>Authorized.Test.S01E01</title>
          <guid>provider-result-1</guid>
          <pubDate>Fri, 21 Aug 2026 12:00:00 GMT</pubDate>
          <enclosure url="https://provider.invalid/download?id=1&amp;apikey=fixture-secret" length="1073741824" />
          <torznab:attr name="size" value="1073741824" />
          <torznab:attr name="category" value="5000" />
          <torznab:attr name="seeders" value="42" />
          <torznab:attr name="peers" value="51" />
        </item></channel>
      </rss>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const configuration = JSON.stringify([{
      id: "fixture-indexer",
      name: "Fixture Indexer",
      protocol: "torznab",
      baseUrl: `http://127.0.0.1:${address.port}/api`,
      apiKey: "fixture-secret",
      enabled: true,
      categories: [5000],
      allowPrivateAddress: true,
    }]);
    const previousConfiguration = process.env.NOVI_INDEXERS_JSON;
    process.env.NOVI_INDEXERS_JSON = configuration;
    const response = await request("/api/v1/indexers/search?query=authorized", "application/json");
    if (previousConfiguration === undefined) delete process.env.NOVI_INDEXERS_JSON;
    else process.env.NOVI_INDEXERS_JSON = previousConfiguration;
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.results[0].title, "Authorized.Test.S01E01");
    assert.equal(body.results[0].size, 1073741824);
    assert.equal(body.results[0].seeders, 42);
    assert.match(requestUrl, /t=search/);
    assert.match(requestUrl, /apikey=fixture-secret/);
    assert.doesNotMatch(JSON.stringify(body), /fixture-secret|download/i);
  } finally {
    server.close();
    await once(server, "close");
  }
});
