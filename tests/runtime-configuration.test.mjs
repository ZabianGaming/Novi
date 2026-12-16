import "./fixtures/register.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { supabaseFixture } from "./fixtures/supabase.mjs";

const originalTorBox = process.env.TORBOX_API_KEY;
process.env.TORBOX_API_KEY = "environment-fallback";
const supabase = await supabaseFixture();
const restore = await supabase.useAsTestAccount();
process.env.NOVI_CONFIG_ENCRYPTION_KEY = "runtime-configuration-test-key-with-32-characters";
const configuration = await import("../modules/settings/runtime-configuration.ts");

after(async () => {
  restore(); await supabase.close();
  if (originalTorBox === undefined) delete process.env.TORBOX_API_KEY; else process.env.TORBOX_API_KEY = originalTorBox;
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
});

const storedValue = async (key) => (await supabase.pg.query("select value from public.novi_server_configuration where server_id = $1 and key = $2", [supabase.serverId, key])).rows[0]?.value;

test("admin runtime settings are encrypted, masked, hydrated, and clear back to env", async () => {
  let settings = await configuration.saveRuntimeConfiguration({ values: { TORBOX_API_KEY: "saved-torbox-key", NOVI_PUBLIC_URL: "https://novi.example.test" } });
  const stored = await storedValue("runtime.TORBOX_API_KEY");
  assert.ok(stored);
  assert.equal(stored.includes("saved-torbox-key"), false, "saved credentials are encrypted at rest");
  assert.equal(process.env.TORBOX_API_KEY, "saved-torbox-key");
  const torbox = settings.find((item) => item.key === "TORBOX_API_KEY");
  assert.equal(torbox.configured, true);
  assert.equal(torbox.value, "");
  assert.equal(torbox.source, "settings");
  assert.equal(settings.find((item) => item.key === "NOVI_PUBLIC_URL").value, "https://novi.example.test");

  delete process.env.TORBOX_API_KEY;
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
  await configuration.hydrateRuntimeConfiguration();
  assert.equal(process.env.TORBOX_API_KEY, "saved-torbox-key");

  settings = await configuration.saveRuntimeConfiguration({ clear: ["TORBOX_API_KEY"], values: {} });
  assert.equal(process.env.TORBOX_API_KEY, "environment-fallback");
  assert.equal(settings.find((item) => item.key === "TORBOX_API_KEY").source, "environment");
  assert.equal(await storedValue("runtime.TORBOX_API_KEY"), undefined);
});

test("the owner can show a saved credential, but never deployment connection secrets or plain values", async () => {
  await configuration.saveRuntimeConfiguration({ values: { SUBDL_API_KEY: "saved-subdl-key" } });
  assert.equal(await configuration.revealRuntimeSetting("SUBDL_API_KEY"), "saved-subdl-key");
  assert.equal(await configuration.revealRuntimeSetting("OPENSUBTITLES_API_KEY"), process.env.OPENSUBTITLES_API_KEY?.trim() || "");
  for (const key of ["SUPABASE_SECRET_KEY", "NOVI_PUBLIC_URL", "UNKNOWN_KEY", 7]) {
    await assert.rejects(configuration.revealRuntimeSetting(key), (error) => error.code === "setting_not_revealable");
  }
  await configuration.saveRuntimeConfiguration({ clear: ["SUBDL_API_KEY"], values: {} });
});

test("runtime setup validates URLs and the enrollment secret", async () => {
  await assert.rejects(() => configuration.saveRuntimeConfiguration({ values: { NOVI_PUBLIC_URL: "ftp://invalid" } }), /HTTP or HTTPS/);
  await assert.rejects(() => configuration.saveRuntimeConfiguration({ values: { NOVI_SERVER_ACCESS_CODE: "short" } }), /at least 10/);
});

test("connection values stay deployment-only: they are never saved, cleared or loaded from settings", async () => {
  const deployment = process.env.SUPABASE_SECRET_KEY;
  await assert.rejects(configuration.saveRuntimeConfiguration({ values: { SUPABASE_SECRET_KEY: "different-credential" } }), (error) => error.code === "deployment_setting_required");
  await assert.rejects(configuration.saveRuntimeConfiguration({ clear: ["NOVI_SERVER_ID"] }), (error) => error.code === "deployment_setting_required");
  // Even a row written by older code is ignored.
  await supabase.pg.query("insert into public.novi_server_configuration (server_id, key, value, updated_at) values ($1, 'runtime.SUPABASE_SECRET_KEY', 'stale', now())", [supabase.serverId]).catch(() => {});
  delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
  await configuration.hydrateRuntimeConfiguration();
  assert.equal(process.env.SUPABASE_SECRET_KEY, deployment);
});

test("without a Supabase connection there are no saved settings and saving fails cleanly", async () => {
  const url = process.env.SUPABASE_URL; delete process.env.SUPABASE_URL;
  try {
    delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
    await configuration.hydrateRuntimeConfiguration();
    await assert.rejects(configuration.saveRuntimeConfiguration({ values: { TORBOX_API_KEY: "x" } }), (error) => error.code === "settings_storage_unavailable");
  } finally { process.env.SUPABASE_URL = url; }
});
