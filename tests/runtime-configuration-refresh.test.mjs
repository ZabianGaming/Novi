import assert from "node:assert/strict";
import { after, test } from "node:test";

// Cloud settings are re-read every minute. On Cloudflare a reload belongs to
// whichever request started it; cancelling that request cancels the reload.
// Other requests must keep using the last good settings instead of waiting on
// or failing with that request's reload.
const names = ["NOVI_CONFIGURATION_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID", "NOVI_CONFIG_ENCRYPTION_KEY"];
const previous = Object.fromEntries(names.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
Object.assign(process.env, { NOVI_CONFIGURATION_STORE: "supabase", SUPABASE_URL: "https://settings.example.test", SUPABASE_SECRET_KEY: "settings-test-secret", NOVI_SERVER_ID: "refresh-test", NOVI_CONFIG_ENCRYPTION_KEY: "refresh-test-encryption-key-with-32-chars" });
let respond = async () => Response.json([]);
let reads = 0;
globalThis.fetch = (...args) => { reads++; return respond(...args); };
const { hydrateRuntimeConfiguration } = await import("../modules/settings/runtime-configuration.ts");

after(() => {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
});

const settles = (promise, ms = 500) => Promise.race([promise.then(() => "resolved", () => "rejected"), new Promise((resolve) => setTimeout(() => resolve("pending"), ms))]);
const expire = () => { globalThis.__NOVI_RUNTIME_CONFIGURATION__.loadedAt = Date.now() - 61_000; };

test("an expired reload that never settles does not hold up later requests", async () => {
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
  await hydrateRuntimeConfiguration();
  expire();
  respond = () => new Promise(() => {}); // the request that started the reload was cancelled
  assert.equal(await settles(hydrateRuntimeConfiguration()), "resolved", "the request that triggers the reload");
  assert.equal(await settles(hydrateRuntimeConfiguration()), "resolved", "a concurrent request");
});

test("a failed reload keeps the last good settings and retries later", async () => {
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
  respond = async () => Response.json([]);
  await hydrateRuntimeConfiguration();
  expire();
  // 400 is not retried by supabase-js, so the reload fails promptly.
  respond = async () => Response.json({ message: "unavailable" }, { status: 400 });
  assert.equal(await settles(hydrateRuntimeConfiguration()), "resolved");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await settles(hydrateRuntimeConfiguration()), "resolved");
  respond = async () => Response.json([]);
  reads = 0;
  expire();
  await hydrateRuntimeConfiguration();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(reads > 0, "a later request reloads the settings again");
});

test("the reload is handed to the keep-alive hook so a cancelled request cannot stop it", async () => {
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
  respond = async () => Response.json([]);
  await hydrateRuntimeConfiguration();
  expire();
  const kept = [];
  await hydrateRuntimeConfiguration({ waitUntil: (promise) => kept.push(promise) });
  assert.equal(kept.length, 1);
  await kept[0];
});

test("a first load that fails is not reused by later requests", async () => {
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
  respond = async () => Response.json({ message: "unavailable" }, { status: 400 });
  await assert.rejects(hydrateRuntimeConfiguration());
  respond = async () => Response.json([]);
  await hydrateRuntimeConfiguration();
});
