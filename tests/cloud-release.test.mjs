import assert from "node:assert/strict";
import test from "node:test";
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { cloudWorkerConfig } from "../build/cloud-profile.ts";
import { prepareCloudRelease, releaseTargets } from "../scripts/cloud-release.mjs";
import { smokeCloudRelease } from "../scripts/smoke-cloud-release.mjs";

async function fixture(target, run) {
  const root = await mkdtemp(join(tmpdir(), "novi-cloud-release-test-"));
  try {
    const artifactDirectory = join(root, "artifact"), runnerTemp = join(root, "runner");
    await mkdir(join(artifactDirectory, "server"), { recursive: true });
    await mkdir(join(artifactDirectory, "client"));
    await mkdir(runnerTemp);
    const config = { ...cloudWorkerConfig(target), compatibility_date: "2026-05-15", compatibility_flags: ["nodejs_compat"], main: "index.js", assets: { binding: "ASSETS", directory: "../client" }, preview_urls: false, keep_vars: true };
    await writeFile(join(artifactDirectory, "server/wrangler.json"), JSON.stringify(config));
    await writeFile(join(artifactDirectory, "server/index.js"), "export default {};");
    const secrets = { SUPABASE_URL: "https://shared.supabase.co", SUPABASE_PUBLISHABLE_KEY: "fixture-publishable", SUPABASE_SECRET_KEY: "fixture-private-secret",
      NOVI_SERVER_ID: target === "preview" ? "preview-fixture" : "home", NOVI_PRODUCTION_SERVER_ID: "home", NOVI_PRODUCTION_SUPABASE_URL: "https://shared.supabase.co",
      NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: target === "preview" ? "true" : "false", NOVI_OWNER_EMAIL: "owner@example.com", NOVI_PUBLIC_URL: releaseTargets[target].publicUrl,
      NOVI_CONFIG_ENCRYPTION_KEY: "x".repeat(32), NOVI_PLAYBACK_TOKEN_SECRET: "y".repeat(32) };
    const options = { target, event: "push", ref: releaseTargets[target].ref, runnerTemp, artifactDirectory, secretsJson: JSON.stringify(secrets) };
    await run({ root, config, options, secrets, artifactDirectory, runnerTemp });
  } finally { await rm(root, { recursive: true, force: true }); }
}

for (const target of ["preview", "production"]) {
  test(`${target} prepares only the matching artifact, branch, URL and shared database identity`, () => fixture(target, async ({ options, secrets }) => {
    const release = await prepareCloudRelease(options);
    assert.deepEqual(JSON.parse(await readFile(release.secretsFile, "utf8")), secrets);
    assert.equal(release.publicUrl, target === "production" ? "https://novi.kellar-drew.workers.dev" : "https://novi-cloud-preview.kellar-drew.workers.dev");
    if (process.platform !== "win32") assert.equal((await stat(release.secretsFile)).mode & 0o777, 0o600);
    await assert.rejects(prepareCloudRelease(options), "must not overwrite a secrets file");
  }));

  test(`${target} rejects unsafe release context and credentials before writing secrets`, () => fixture(target, async ({ options, secrets, runnerTemp, artifactDirectory }) => {
    const changedSecrets = changes => ({ secretsJson: JSON.stringify({ ...secrets, ...changes }) });
    const cases = [
      { ref: "refs/heads/codex/a-feature" }, { ref: releaseTargets[target === "preview" ? "production" : "preview"].ref },
      { ref: "refs/tags/main" }, { event: "pull_request" }, { target: "unknown" }, { runnerTemp: "" },
      { secretsJson: "invalid-secret-json-private-value" }, { secretsJson: "[]" },
      changedSecrets({ NOVI_PUBLIC_URL: "https://other.workers.dev" }),
      changedSecrets({ NOVI_PUBLIC_URL: `${secrets.NOVI_PUBLIC_URL}/auth/callback` }),
      changedSecrets({ NOVI_AUTH_DISABLED_FOR_TESTS: "1" }), changedSecrets({ NOVI_PLAYBACK_TOKEN_SECRET: "short" }),
      changedSecrets({ NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT: target === "preview" ? "false" : "true" }),
      changedSecrets({ NOVI_SERVER_ID: target === "preview" ? "home" : "preview-fixture" }),
      changedSecrets({ SUPABASE_URL: "https://other.supabase.co", NOVI_PRODUCTION_SUPABASE_URL: "https://third.supabase.co" }),
      changedSecrets({ SUPABASE_SECRET_KEY: 123 }), changedSecrets({ NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE: "yes" }),
    ];
    for (const changes of cases) await assert.rejects(prepareCloudRelease({ ...options, ...changes }), error => !error.message.includes("invalid-secret-json-private-value"));
    await writeFile(join(artifactDirectory, "client/leak.js"), secrets.SUPABASE_SECRET_KEY);
    await assert.rejects(prepareCloudRelease(options), error => !error.message.includes(secrets.SUPABASE_SECRET_KEY));
    await assert.rejects(access(join(runnerTemp, "novi-cloud-release")), "failed validation must not materialize credentials");
  }));
}

test("hosted smoke checks only configured auth, login/assets and rejected unauthenticated requests", () => fixture("production", async ({ root, secrets }) => {
  const path = join(root, "smoke-secrets.json");
  await writeFile(path, JSON.stringify(secrets));
  const calls = [];
  let wrongKey = false, css = "/assets/login.css", expose = false, protectedStatus = 401, originStatus = 403;
  const fetcher = async (url, init) => {
    calls.push({ path: url.pathname, method: init.method ?? "GET" });
    assert.equal(url.origin, releaseTargets.production.publicUrl);
    assert.equal(init.redirect, "error");
    assert.equal(init.headers?.cookie, undefined);
    if (url.pathname === "/api/v1/auth/config") return Response.json({ configured: true, url: secrets.SUPABASE_URL, publishableKey: wrongKey ? "wrong-key" : secrets.SUPABASE_PUBLISHABLE_KEY }, { headers: { "cache-control": "private, no-store" } });
    if (url.pathname === "/login") return new Response(`Welcome back<link href="${css}">${expose ? secrets.SUPABASE_SECRET_KEY : ""}`);
    if (url.pathname === "/assets/login.css") return new Response("body {}", { headers: { "content-type": "text/css" } });
    if (url.pathname === "/api/v1/profiles/streaming") return new Response(null, { status: protectedStatus });
    assert.equal(url.pathname, "/api/v1/auth/session");
    assert.equal(init.method, "POST"); assert.equal(init.headers.origin, "https://foreign.invalid"); assert.equal(init.body, undefined);
    return new Response(null, { status: originStatus });
  };
  await smokeCloudRelease("production", path, fetcher);
  assert.deepEqual(calls.map(call => call.path), ["/api/v1/auth/config", "/login", "/assets/login.css", "/api/v1/profiles/streaming", "/api/v1/auth/session"]);
  wrongKey = true; await assert.rejects(smokeCloudRelease("production", path, fetcher)); wrongKey = false;
  css = "https://foreign.invalid/leak.css"; await assert.rejects(smokeCloudRelease("production", path, fetcher)); css = "/assets/login.css";
  expose = true; await assert.rejects(smokeCloudRelease("production", path, fetcher)); expose = false;
  protectedStatus = 200; await assert.rejects(smokeCloudRelease("production", path, fetcher)); protectedStatus = 401;
  originStatus = 200; await assert.rejects(smokeCloudRelease("production", path, fetcher));
}));

test("GitHub deployment requires successful checks and never releases feature branches or pull requests", async () => {
  const workflow = parse(await readFile(new URL("../.github/workflows/cloud-release.yml", import.meta.url), "utf8"));
  assert.deepEqual(workflow.on.push.branches, ["**"]);
  assert.ok(!workflow.on.pull_request_target);
  const deploy = workflow.jobs.deploy;
  assert.deepEqual(deploy.needs, ["checks", "cloud"]);
  // Evaluate the workflow's actual GitHub condition over the supported contexts.
  const eligible = new Function("github", `return (${deploy.if});`);
  for (const event of ["push", "workflow_dispatch", "pull_request", "pull_request_target"]) {
    for (const ref of ["refs/heads/main", "refs/heads/develop", "refs/heads/codex/feature", "refs/pull/42/merge", "refs/tags/main"]) {
      assert.equal(eligible({ event_name: event, ref }), ["push", "workflow_dispatch"].includes(event) && ["refs/heads/main", "refs/heads/develop"].includes(ref));
    }
  }
  assert.equal(deploy.concurrency["cancel-in-progress"], false);
  assert.equal(workflow.permissions.contents, "read");
  for (const job of [workflow.jobs.checks, workflow.jobs.cloud]) assert.ok(!JSON.stringify(job).includes("${{ secrets."), "build/test jobs must not receive release credentials");
  assert.ok(deploy.steps.some(step => step.name === "Verify release is still the branch head"));
  assert.equal(deploy.steps.at(-1).if, "always()");
});
