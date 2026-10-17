import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalD1 } from "../services/local-d1.mjs";

test("every cloud store protects bootstrap values from local runtime overrides", async () => {
  const names = ["NOVI_CONFIGURATION_STORE", "NOVI_CATALOG_STORE", "NOVI_SOURCE_STORE", "NOVI_JOB_STORE", "NOVI_PLAYBACK_STORE", "NOVI_POLICY_STORE", "SUPABASE_SECRET_KEY", "NOVI_CONFIG_ENCRYPTION_KEY"];
  const previous = Object.fromEntries(names.map((key) => [key, process.env[key]]));
  const root = await mkdtemp(join(tmpdir(), "novi-cloud-bootstrap-"));
  const db = createLocalD1(join(root, "test.sqlite3"));
  try {
    Object.assign(process.env, { NOVI_CONFIGURATION_STORE: "local", NOVI_CATALOG_STORE: "local", NOVI_SOURCE_STORE: "local", NOVI_JOB_STORE: "local", NOVI_PLAYBACK_STORE: "local", NOVI_POLICY_STORE: "local", NOVI_CONFIG_ENCRYPTION_KEY: "test-encryption-key-for-bootstrap-policy" });
    globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: db };
    const settings = await import("../modules/settings/runtime-configuration.ts");
    await settings.saveRuntimeConfiguration({ values: { SUPABASE_SECRET_KEY: "saved-local-test-credential" } });
    for (const store of ["NOVI_CATALOG_STORE", "NOVI_SOURCE_STORE", "NOVI_JOB_STORE", "NOVI_PLAYBACK_STORE", "NOVI_POLICY_STORE"]) {
      process.env[store] = "supabase";
      process.env.SUPABASE_SECRET_KEY = "deployment-only-credential";
      delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
      await settings.hydrateRuntimeConfiguration();
      assert.equal(process.env.SUPABASE_SECRET_KEY, "deployment-only-credential");
      await assert.rejects(settings.saveRuntimeConfiguration({ values: { SUPABASE_SECRET_KEY: "different-credential" } }), (error) => error.code === "deployment_setting_required");
      await assert.rejects(settings.saveRuntimeConfiguration({ clear: ["NOVI_SERVER_ID"] }), (error) => error.code === "deployment_setting_required");
      process.env[store] = "local";
    }
  } finally {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    delete globalThis.__NOVI_RUNTIME_BINDINGS__; delete globalThis.__NOVI_RUNTIME_CONFIGURATION__;
    db.close(); await rm(root, { recursive: true, force: true });
  }
});
