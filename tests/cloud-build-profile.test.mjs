import assert from "node:assert/strict";
import test from "node:test";
import { cloudBuildTarget, cloudWorkerConfig, isolateCloudBuildEnvironment } from "../build/cloud-profile.ts";
import { assertCloudDeploymentIdentity } from "../modules/deployment/profile.ts";
import { verifyCloudArtifact } from "../scripts/cloud-artifact.mjs";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("cloud profile is explicit and removes local application values before plugin evaluation", () => {
  const env = { NOVI_BUILD_PROFILE: "cloud", NOVI_CLOUD_TARGET: "preview", NOVI_AUTH_DISABLED_FOR_TESTS: "1", NOVI_STANDALONE: "1", NOVI_MEDIA_WORKER_TOKEN: "secret", NEXT_PUBLIC_SUPABASE_URL: "private", VITE_KEY: "secret", SUPABASE_SECRET_KEY: "secret", TORBOX_API_KEY: "secret", PATH: "tools" };
  assert.equal(cloudBuildTarget(env), "preview");
  assert.throws(() => cloudBuildTarget({ NOVI_CLOUD_TARGET: "wrong" })); assert.throws(() => cloudBuildTarget({ CLOUDFLARE_ENV: "production" }));
  isolateCloudBuildEnvironment(env);
  assert.deepEqual(Object.keys(env).sort(), ["CLOUDFLARE_INCLUDE_PROCESS_ENV", "CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV", "NOVI_BUILD_PROFILE", "NOVI_CLOUD_TARGET", "PATH"].sort());
  assert.equal(cloudWorkerConfig("production").name, "novi");
  assert.equal(cloudWorkerConfig("preview").name, "novi-cloud-preview");
  assert.equal(cloudWorkerConfig("production").workers_dev, true); assert.equal(cloudWorkerConfig("preview").vars.NOVI_CLOUD_MAINTENANCE_ENABLED, "false");
  // Scheduled maintenance: production only, with its window Cron Trigger; never the shared preview.
  assert.equal(cloudWorkerConfig("production").vars.NOVI_SCHEDULED_MAINTENANCE_ENABLED, "true");
  assert.equal(cloudWorkerConfig("preview").vars.NOVI_SCHEDULED_MAINTENANCE_ENABLED, "false");
  assert.deepEqual(cloudWorkerConfig("production").triggers.crons, ["*/15 7-10 * * *"]);
  assert.deepEqual(cloudWorkerConfig("preview").triggers.crons, []);
  assert.equal(cloudWorkerConfig("preview").observability.logs.invocation_logs, true);
  assert.equal(cloudWorkerConfig("production").observability.logs.invocation_logs, false);
});

test("cloud identity requires separate preview projects and namespaces and pins production", () => {
  const env = { NOVI_DEPLOYMENT_ENVIRONMENT: "preview", NOVI_SERVER_ID: "test-preview", NOVI_PRODUCTION_SERVER_ID: "home", SUPABASE_URL: "https://test.supabase.co", NOVI_PRODUCTION_SUPABASE_URL: "https://home.supabase.co", NOVI_PUBLIC_URL: "https://preview.example.com", SUPABASE_PUBLISHABLE_KEY: "public", SUPABASE_SECRET_KEY: "private", NOVI_OWNER_EMAIL: "owner@example.com", NOVI_CONFIG_ENCRYPTION_KEY: "x".repeat(32), NOVI_PLAYBACK_TOKEN_SECRET: "y".repeat(32) };
  assert.doesNotThrow(() => assertCloudDeploymentIdentity(env));
  for (const edit of [{ NOVI_SERVER_ID: "home" }, { SUPABASE_URL: env.NOVI_PRODUCTION_SUPABASE_URL }, { NOVI_DEPLOYMENT_ENVIRONMENT: "" }, { NOVI_CONFIG_ENCRYPTION_KEY: "short" }, { NOVI_PUBLIC_URL: "http://preview.example.com" }, { NOVI_PUBLIC_URL: "https://user:pass@preview.example.com" }]) assert.throws(() => assertCloudDeploymentIdentity({ ...env, ...edit }));
  assert.throws(() => assertCloudDeploymentIdentity({ ...env, NOVI_DEPLOYMENT_ENVIRONMENT: "production" }));
  assert.doesNotThrow(() => assertCloudDeploymentIdentity({ ...env, NOVI_DEPLOYMENT_ENVIRONMENT: "production", SUPABASE_URL: env.NOVI_PRODUCTION_SUPABASE_URL, NOVI_SERVER_ID: "home" }));
  const shared = { ...env, SUPABASE_URL: env.NOVI_PRODUCTION_SUPABASE_URL, NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: "true" };
  assert.doesNotThrow(() => assertCloudDeploymentIdentity(shared));
  for (const edit of [{ NOVI_SERVER_ID: "home" }, { NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: "false" }, { NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: "TRUE" }, { NOVI_CLOUD_MAINTENANCE_ENABLED: "true" }, { NOVI_RETENTION_EXECUTION_ENABLED: "true" }, { NOVI_RESUME_EXPIRY_ENABLED: "true" }, { NOVI_SCHEDULED_MAINTENANCE_ENABLED: "true" }, { NOVI_DEPLOYMENT_ENVIRONMENT: "production", NOVI_SERVER_ID: "home" }]) assert.throws(() => assertCloudDeploymentIdentity({ ...shared, ...edit }));
});

test("artifact inspection rejects local bindings, credential files and leaked build credentials", async () => {
  const directory = await mkdtemp(join(tmpdir(), "novi-cloud-artifact-"));
  try {
    await mkdir(join(directory, "server")); await mkdir(join(directory, "client"));
    const config = { ...cloudWorkerConfig("preview"), compatibility_date: "2026-05-15", compatibility_flags: ["nodejs_compat"], main: "index.js", assets: { binding: "ASSETS", directory: "../client" }, preview_urls: false, keep_vars: true };
    const save = value => writeFile(join(directory, "server/wrangler.json"), JSON.stringify(value));
    await save(config); await writeFile(join(directory, "server/index.js"), "export default {};");
    await verifyCloudArtifact(directory, "preview");
    await assert.rejects(verifyCloudArtifact(directory, "production"));
    const production = { ...config, ...cloudWorkerConfig("production") };
    await save(production); await verifyCloudArtifact(directory, "production");
    await assert.rejects(verifyCloudArtifact(directory, "preview"));
    await save({ ...production, name: "novi-cloud-production" }); await assert.rejects(verifyCloudArtifact(directory, "production"));
    await save({ ...production, workers_dev: false }); await assert.rejects(verifyCloudArtifact(directory, "production"));
    await save({ ...production, triggers: { crons: [] } }); await assert.rejects(verifyCloudArtifact(directory, "production"), /trigger/);
    await save({ ...config, triggers: { crons: ["*/15 7-10 * * *"] } }); await assert.rejects(verifyCloudArtifact(directory, "preview"), /trigger/);
    await save({ ...config, vars: { ...config.vars, NOVI_SCHEDULED_MAINTENANCE_ENABLED: "true" } }); await assert.rejects(verifyCloudArtifact(directory, "preview"));
    await assert.rejects(verifyCloudArtifact(directory, "invalid"));
    await save({ ...config, d1_databases: [{ binding: "DB" }] }); await assert.rejects(verifyCloudArtifact(directory, "preview"));
    await save({ ...config, workflows: production.workflows }); await assert.rejects(verifyCloudArtifact(directory, "preview"), /Workflow binding/);
    await save(config);
    const secret = "fixture-secret-that-must-never-ship";
    await writeFile(join(directory, "client/main.js"), `const secret = '${secret}';`);
    await assert.rejects(verifyCloudArtifact(directory, "preview", [secret]), error => !error.message.includes(secret));
    await writeFile(join(directory, "client/main.js"), "export {};");
    await writeFile(join(directory, "server/.dev.vars"), "SECRET=hidden");
    await assert.rejects(verifyCloudArtifact(directory, "preview"));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
