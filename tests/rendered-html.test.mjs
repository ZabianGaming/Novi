import assert from "node:assert/strict";
import test from "node:test";

async function request(path = "/", accept = "text/html") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}-${path}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${path}`, { headers: { accept } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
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
  assert.match(html, /GET \/api\/v1\/capabilities/);
  assert.doesNotMatch(html, /The Last Horizon|Signal Lost|Recently added|Continue watching/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
});

test("publishes enabled modules through the capability contract", async () => {
  const response = await request("/api/v1/capabilities", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.equal(body.apiVersion, "v1");
  assert.deepEqual(body.modules.map((module) => module.moduleId), ["core", "web-shell", "metadata-tvdb"]);
  assert.ok(body.modules.every((module) => module.state !== "disabled"));
  assert.ok(body.modules[0].featureFlags.includes("core.capabilities"));
  assert.equal(body.modules[2].state, "degraded");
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
