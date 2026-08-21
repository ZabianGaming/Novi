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

test("renders the Novi foundation experience", async () => {
  const response = await request();
  assert.equal(response.status, 200);
  const html = await response.text();

  assert.match(html, /<title>Novi — Your media, beautifully unified<\/title>/i);
  assert.match(html, /The Last Horizon/);
  assert.match(html, /One experience\. Independent modules\./);
  assert.match(html, /GET \/api\/v1\/capabilities/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/i);
});

test("publishes enabled modules through the capability contract", async () => {
  const response = await request("/api/v1/capabilities", "application/json");
  assert.equal(response.status, 200);
  const body = await response.json();

  assert.equal(body.apiVersion, "v1");
  assert.deepEqual(body.modules.map((module) => module.moduleId), ["core", "web-shell"]);
  assert.ok(body.modules.every((module) => module.state !== "disabled"));
  assert.ok(body.modules[0].featureFlags.includes("core.capabilities"));
});
