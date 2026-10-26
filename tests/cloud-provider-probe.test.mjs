import assert from "node:assert/strict";
import test from "node:test";
import worker, { PROVIDER_PROBES } from "../worker/provider-probe.mjs";

test("temporary cloud probe is private, expires and never accepts caller-selected destinations", async () => {
  const env = { PROBE_TOKEN: "fixture-private-token-with-32-characters", PROBE_EXPIRES_AT: String(Date.now() + 600_000) };
  const request = (path = "/probe", token = env.PROBE_TOKEN) => new Request(`https://probe.test${path}`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
  const original = globalThis.fetch; let active = 0, maximum = 0, calls = 0, cancellations = 0;
  globalThis.fetch = async (url, init) => {
    assert.ok(PROVIDER_PROBES.some(([, endpoint]) => endpoint === url)); assert.equal(init.method, "GET"); assert.equal(init.redirect, "manual");
    calls++; active++; maximum = Math.max(maximum, active);
    await Promise.resolve(); active--;
    return new Response(new ReadableStream({ cancel() { cancellations++; } }), { status: 403 });
  };
  try {
    assert.equal((await worker.fetch(request("/probe?url=http://127.0.0.1"), env)).status, 404);
    assert.equal((await worker.fetch(request("/probe", "wrong"), env)).status, 401);
    assert.equal((await worker.fetch(request(), { ...env, PROBE_EXPIRES_AT: "1" })).status, 503);
    assert.equal((await worker.fetch(request(), { ...env, PROBE_EXPIRES_AT: String(Date.now() + 3_600_000) })).status, 503);
    assert.equal(calls, 0);
    const response = await worker.fetch(request(), env); assert.equal(response.status, 200); assert.match(response.headers.get("cache-control"), /no-store/);
    const body = await response.json(); assert.equal(body.results.length, 12); assert.equal(calls, 12); assert.ok(maximum <= 2); assert.equal(cancellations, 12);
    assert.equal(body.providerSearchVerified, false); assert.equal(body.mediaPlaybackVerified, false); assert.ok(!JSON.stringify(body).includes(env.PROBE_TOKEN));
    globalThis.fetch = async () => { throw Error("https://private.example/?key=secret"); };
    const failed = await (await worker.fetch(request(), env)).text(); assert.ok(!failed.includes("private.example") && !failed.includes("secret"));
  } finally { globalThis.fetch = original; }
});
