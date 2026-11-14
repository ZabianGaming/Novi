import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalD1 } from "../services/local-d1.mjs";

const names = ["NOVI_CONFIGURATION_STORE", "SUPABASE_URL", "SUPABASE_SECRET_KEY", "NOVI_SERVER_ID", "NOVI_CONFIG_ENCRYPTION_KEY", "TORBOX_API_KEY"];
const original = Object.fromEntries(names.map((key) => [key, process.env[key]]));
Object.assign(process.env, { NOVI_CONFIGURATION_STORE: "supabase", SUPABASE_URL: "https://configuration.example.test", SUPABASE_SECRET_KEY: "server-secret-test-key", NOVI_SERVER_ID: "test-family", NOVI_CONFIG_ENCRYPTION_KEY: "cloud-config-encryption-test-key-32", TORBOX_API_KEY: "environment-key" });
const store = await import("../modules/settings/server-configuration.ts");
const runtime = await import("../modules/settings/runtime-configuration.ts");
const { readConfigurationForMigration } = await import("../scripts/migrate-server-configuration.mjs");
const { saveLibrarySettings, getLibrarySettings } = await import("../modules/library/settings.ts");
const { loadTorBoxPlaybackSettings, TORBOX_PLAYBACK_SETTINGS_KEY } = await import("../modules/torbox/playback-settings.ts");
const { loadConnectionSettings, saveConnectionSettings } = await import("../modules/network/connections.ts");
const { loadPlaybackSettings, PLAYBACK_SETTINGS_KEY } = await import("../modules/playback/settings.ts");
const root = await mkdtemp(join(tmpdir(), "novi-cloud-settings-"));
const database = createLocalD1(join(root, "novi.sqlite3"));
const originalFetch = globalThis.fetch;
const rows = new Map();
let fail = false;
let holdNextRead = false;
let releaseRead;
const requests = [];
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  requests.push(url);
  assert.equal(url.origin, "https://configuration.example.test");
  assert.equal(request.headers.get("apikey"), "server-secret-test-key");
  if (fail) return Response.json({ message: "provider failure includes secret-must-not-leak" }, { status: 503 });
  if (url.pathname.endsWith("/rpc/novi_write_server_configuration")) {
    const body = await request.json();
    assert.equal(body.p_server_id, "test-family");
    for (const [key, value] of Object.entries(body.p_values)) rows.set(key, { key, value, updated_at: new Date().toISOString() });
    for (const key of body.p_removed_keys) rows.delete(key);
    return new Response(null, { status: 204 });
  }
  assert.equal(url.searchParams.get("server_id"), "eq.test-family");
  const wanted = url.searchParams.get("key");
  const response = Response.json([...rows.values()].filter((row) => !wanted || wanted.includes(`"${row.key}"`) || wanted.slice(4, -1).split(",").includes(row.key)));
  if (holdNextRead) { holdNextRead = false; await new Promise((resolve) => { releaseRead = resolve; }); }
  return response;
};
after(async () => {
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  delete globalThis.__NOVI_RUNTIME_BINDINGS__;
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
  database.close();
  await rm(root, { recursive: true, force: true });
});

test("cloud settings preserve encryption, scope and defaults without a local database", async (t) => {
  await t.test("reuse hydrated cloud settings for 60 seconds and coalesce concurrent refreshes", async () => {
    const now = Date.now; let clock = 100_000; Date.now = () => clock;
    try {
      delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
      await runtime.hydrateRuntimeConfiguration(); const before = requests.length;
      clock += 59_999; await runtime.hydrateRuntimeConfiguration(); assert.equal(requests.length, before);
      // An expired load refreshes in the background; requests keep the last good settings.
      const kept = []; const lifetime = { waitUntil: (promise) => kept.push(promise) };
      clock++; await Promise.all([runtime.hydrateRuntimeConfiguration(lifetime),runtime.hydrateRuntimeConfiguration(lifetime)]);
      assert.equal(kept.length, 1); await Promise.all(kept);
      assert.equal(requests.length, before + 1);
    } finally { Date.now = now; delete globalThis.__NOVI_RUNTIME_CONFIGURATION__; }
  });
  await t.test("provider settings save ciphertext and hydrate without SQLite", async () => {
    const settings = await runtime.saveRuntimeConfiguration({ values: { TORBOX_API_KEY: "cloud-torbox-key" } });
    assert.equal(settings.find((row) => row.key === "TORBOX_API_KEY").value, "");
    assert.ok(!rows.get("runtime.TORBOX_API_KEY").value.includes("cloud-torbox-key"));
    assert.equal(process.env.TORBOX_API_KEY, "cloud-torbox-key");
    delete process.env.TORBOX_API_KEY;
    delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
    await runtime.hydrateRuntimeConfiguration();
    assert.equal(process.env.TORBOX_API_KEY, "cloud-torbox-key");
  });
  await t.test("bootstrap edits cannot redirect the store or change owner identity", async () => {
    await runtime.saveRuntimeConfiguration({ values: { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SECRET_KEY: "" } });
    await assert.rejects(runtime.saveRuntimeConfiguration({ values: { SUPABASE_URL: "https://attacker.test" } }), /deployment environment/);
    await assert.rejects(runtime.saveRuntimeConfiguration({ clear: ["NOVI_OWNER_EMAIL"] }), /deployment environment/);
    assert.equal(process.env.SUPABASE_URL, "https://configuration.example.test");
  });
  await t.test("an older in-flight hydration cannot overwrite a completed save", async () => {
    delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
    holdNextRead = true;
    const hydration = runtime.hydrateRuntimeConfiguration();
    while (!releaseRead) await new Promise(setImmediate);
    await runtime.saveRuntimeConfiguration({ values: { TORBOX_API_KEY: "newer-cloud-key" } });
    releaseRead();
    await hydration;
    assert.equal(process.env.TORBOX_API_KEY, "newer-cloud-key");
  });
  await t.test("another instance clearing an override resets the captured environment fallback", async () => {
    rows.delete("runtime.TORBOX_API_KEY");
    globalThis.__NOVI_RUNTIME_CONFIGURATION__.loadedAt = 0;
    await runtime.hydrateRuntimeConfiguration();
    assert.equal(process.env.TORBOX_API_KEY, "environment-key");
  });
  await t.test("wrong encryption key fails instead of silently using provider defaults", async () => {
    rows.set("runtime.TORBOX_API_KEY", { key: "runtime.TORBOX_API_KEY", value: "invalid.ciphertext", updated_at: new Date().toISOString() });
    delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
    await assert.rejects(runtime.hydrateRuntimeConfiguration(), /cannot be decrypted/);
    assert.equal(process.env.TORBOX_API_KEY, "environment-key");
    rows.clear();
  });
  await t.test("library, network and playback preferences use the cloud repository", async () => {
    const settings = await getLibrarySettings();
    await saveLibrarySettings({ ...settings, concurrency: 4 });
    assert.equal((await getLibrarySettings()).concurrency, 4);
    await saveConnectionSettings(database, { serverName: "Cloud family" });
    assert.equal((await loadConnectionSettings()).serverName, "Cloud family");
    await store.writeServerConfiguration(null, { [TORBOX_PLAYBACK_SETTINGS_KEY]: "false", [PLAYBACK_SETTINGS_KEY]: JSON.stringify({ maximumTranscodes: 5 }) });
    assert.equal((await loadTorBoxPlaybackSettings(database)).directStreamingEnabled, false);
    assert.equal((await loadPlaybackSettings(database)).maximumTranscodes, 5);
  });
  await t.test("outages preserve environment and local data without leaking upstream errors", async () => {
    fail = true;
    await assert.rejects(store.writeServerConfiguration(database, { library_concurrency: "6" }), /No local copy was changed/);
    await assert.rejects(store.readServerConfiguration(database), (error) => error.status === 503 && !error.message.includes("secret-must-not-leak"));
    await assert.rejects(runtime.saveRuntimeConfiguration({ values: { TORBOX_API_KEY: "must-not-apply" } }));
    assert.equal(process.env.TORBOX_API_KEY, "environment-key");
    fail = false;
    assert.ok(requests.length);
  });
  await t.test("local mode still works and import verifies encryption without changing the source", async () => {
    process.env.NOVI_CONFIGURATION_STORE = "local";
    globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: database };
    delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
    await runtime.saveRuntimeConfiguration({ values: { TORBOX_API_KEY: "local-key", SUPABASE_SECRET_KEY: "local-bootstrap-key" } });
    await store.writeServerConfiguration(database, { library_concurrency: "3" });
    assert.equal((await getLibrarySettings()).concurrency, 3);
    const imported = readConfigurationForMigration(join(root, "novi.sqlite3"), process.env.NOVI_CONFIG_ENCRYPTION_KEY);
    assert.ok(imported.some((row) => row.key === "runtime.TORBOX_API_KEY"));
    assert.ok(!imported.some((row) => row.key === "runtime.SUPABASE_SECRET_KEY"));
    assert.throws(() => readConfigurationForMigration(join(root, "novi.sqlite3"), "wrong-key"), /nothing was uploaded/);
    assert.equal((await store.readServerConfiguration(database, ["library_concurrency"]))[0].value, "3");
    process.env.NOVI_CONFIGURATION_STORE = "invalid";
    assert.throws(store.cloudConfigurationEnabled, /must be local or supabase/);
  });
});
