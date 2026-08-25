import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";

const originalEncryption = process.env.NOVI_CONFIG_ENCRYPTION_KEY;
const originalTorBox = process.env.TORBOX_API_KEY;
process.env.NOVI_CONFIG_ENCRYPTION_KEY = "runtime-configuration-test-key-with-32-characters";
process.env.TORBOX_API_KEY = "environment-fallback";
const configuration = await import("../modules/settings/runtime-configuration.ts");
const root = await mkdtemp(join(tmpdir(), "novi-runtime-settings-"));
const database = createLocalD1(join(root, "novi.sqlite3"));
globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: database };

after(async () => {
  database.close();
  await rm(root, { recursive: true, force: true });
  if (originalEncryption === undefined) delete process.env.NOVI_CONFIG_ENCRYPTION_KEY; else process.env.NOVI_CONFIG_ENCRYPTION_KEY = originalEncryption;
  if (originalTorBox === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = originalTorBox;
  delete globalThis.__NOVI_RUNTIME_BINDINGS__;
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
});

test("admin runtime settings are encrypted, masked, hydrated, and clear back to env", async () => {
  let settings = await configuration.saveRuntimeConfiguration({ values: { TORBOX_API_KEY: "saved-torbox-key", NOVI_PUBLIC_URL: "http://192.168.1.20:3000" } });
  const stored = await database.prepare("SELECT value FROM server_settings WHERE key = ?").bind("runtime.TORBOX_API_KEY").first();
  assert.ok(stored.value);
  assert.equal(stored.value.includes("saved-torbox-key"), false);
  assert.equal(process.env.TORBOX_API_KEY, "saved-torbox-key");
  const torbox = settings.find((item) => item.key === "TORBOX_API_KEY");
  assert.equal(torbox.configured, true);
  assert.equal(torbox.value, "");
  assert.equal(torbox.source, "settings");
  assert.equal(settings.find((item) => item.key === "NOVI_PUBLIC_URL").value, "http://192.168.1.20:3000");

  delete process.env.TORBOX_API_KEY;
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
  await configuration.hydrateRuntimeConfiguration();
  assert.equal(process.env.TORBOX_API_KEY, "saved-torbox-key");

  settings = await configuration.saveRuntimeConfiguration({ clear: ["TORBOX_API_KEY"], values: {} });
  assert.equal(process.env.TORBOX_API_KEY, "environment-fallback");
  assert.equal(settings.find((item) => item.key === "TORBOX_API_KEY").source, "environment");
});

test("runtime setup validates URLs and the enrollment secret", async () => {
  await assert.rejects(() => configuration.saveRuntimeConfiguration({ values: { SUPABASE_URL: "ftp://invalid" } }), /HTTP or HTTPS/);
  await assert.rejects(() => configuration.saveRuntimeConfiguration({ values: { NOVI_SERVER_ACCESS_CODE: "short" } }), /at least 10/);
});
