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
  assert.match(html, /Connect your catalog\./);
  assert.match(html, /Get a TheTVDB API key/);
  assert.match(html, /Metadata provided by TheTVDB/);
  assert.match(html, /One search\. Every enabled indexer\./);
  assert.match(html, /Generic Torznab/);
  assert.match(html, /Generic Newznab/);
  assert.match(html, /Indexer manager/);
  assert.match(html, /1337x/);
  assert.match(html, /AnimeTosho/);
  assert.match(html, /Isohunt2/);
  assert.match(html, /LimeTorrents/);
  assert.match(html, /ThePirateBay/);
  assert.match(html, /TorrentDownloads/);
  assert.match(html, /Torrentio/);
  assert.match(html, /From wanted to downloading\./);
  assert.match(html, /Request content/);
  assert.match(html, /TorBox download/);
  assert.match(html, /GET \/api\/v1\/capabilities/);
  assert.doesNotMatch(html, /The Last Horizon|Signal Lost|Recently added|Continue watching/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
});

test("publishes enabled modules through the capability contract", async () => {
  const response = await request("/api/v1/capabilities", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.equal(body.apiVersion, "v1");
  assert.deepEqual(body.modules.map((module) => module.moduleId), ["core", "web-shell", "metadata-tvdb", "search-indexers", "requests-arr", "acquisition-torbox"]);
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

test("publishes sanitized Sonarr and Radarr configuration health", async () => {
  const response = await request("/api/v1/requests/health", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.providers.map((provider) => provider.provider), ["sonarr", "radarr"]);
  assert.doesNotMatch(JSON.stringify(body), /apiKey|rootFolder|baseUrl|secret/i);
});

test("rejects invalid request identities before contacting a provider", async () => {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-invalid-request`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(new Request("http://localhost/api/v1/requests", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mediaType: "series", externalId: "nope" }),
  }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).detail, "Enter a valid TVDB ID.");
});

test("adds a Sonarr series without exposing its API key", async () => {
  const seen = [];
  const server = createServer(async (incoming, outgoing) => {
    seen.push({ url: incoming.url, key: incoming.headers["x-api-key"], method: incoming.method });
    outgoing.setHeader("content-type", "application/json");
    if (incoming.url?.startsWith("/api/v3/series?")) outgoing.end("[]");
    else if (incoming.url?.startsWith("/api/v3/series/lookup")) outgoing.end(JSON.stringify([{ title: "Fixture Series", tvdbId: 121361 }]));
    else if (incoming.url === "/api/v3/qualityprofile") outgoing.end('[{"id":1}]');
    else if (incoming.url === "/api/v3/rootfolder") outgoing.end('[{"path":"/tv"}]');
    else if (incoming.url === "/api/v3/series" && incoming.method === "POST") outgoing.end(JSON.stringify({ id: 42, title: "Fixture Series", tvdbId: 121361 }));
    else { outgoing.statusCode = 404; outgoing.end("{}"); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const previous = Object.fromEntries(["SONARR_BASE_URL", "SONARR_API_KEY", "SONARR_ALLOW_PRIVATE_ADDRESS"].map((key) => [key, process.env[key]]));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    process.env.SONARR_BASE_URL = `http://127.0.0.1:${address.port}`;
    process.env.SONARR_API_KEY = "fixture-arr-secret";
    process.env.SONARR_ALLOW_PRIVATE_ADDRESS = "true";
    const workerUrl = new URL("../dist/server/index.js", import.meta.url);
    workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-sonarr-request`);
    const { default: worker } = await import(workerUrl.href);
    const response = await worker.fetch(new Request("http://localhost/api/v1/requests", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mediaType: "series", externalId: 121361 }),
    }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.deepEqual(body, { provider: "sonarr", state: "requested", title: "Fixture Series", providerItemId: 42 });
    assert.ok(seen.length >= 5);
    assert.ok(seen.every((entry) => entry.key === "fixture-arr-secret"));
    assert.doesNotMatch(JSON.stringify(body), /fixture-arr-secret|apiKey|rootFolder/i);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    server.close();
    await once(server, "close");
  }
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
