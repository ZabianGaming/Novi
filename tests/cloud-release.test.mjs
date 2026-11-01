import assert from "node:assert/strict";
import test from "node:test";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { cloudWorkerConfig } from "../build/cloud-profile.ts";
import { assertReleaseBranch, prepareCloudRelease, releaseTargets } from "../scripts/cloud-release.mjs";
import { assertLocalRelease, deployCloud } from "../scripts/deploy-cloud.mjs";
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
    const options = { target, event: "manual", ref: target === "production" ? "refs/heads/main" : "refs/heads/codex/feature", runnerTemp, artifactDirectory, secretsJson: JSON.stringify(secrets) };
    await run({ root, config, options, secrets, artifactDirectory, runnerTemp });
  } finally { await rm(root, { recursive: true, force: true }); }
}

for (const target of ["preview", "production"]) {
  test(`${target} prepares only the matching artifact, branch, URL and shared database identity`, () => fixture(target, async ({ options }) => {
    const release = await prepareCloudRelease(options);
    assert.equal(release.secretsFile, undefined, "local releases reuse existing secrets without writing a CI copy");
    assert.equal(release.publicUrl, target === "production" ? "https://novi.kellar-drew.workers.dev" : "https://novi-cloud-preview.kellar-drew.workers.dev");
    assert.deepEqual(await prepareCloudRelease(options), release);
  }));

  test(`${target} rejects unsafe release context and credentials before writing secrets`, () => fixture(target, async ({ options, secrets, runnerTemp, artifactDirectory }) => {
    const changedSecrets = changes => ({ secretsJson: JSON.stringify({ ...secrets, ...changes }) });
    const cases = [
      { ref: target === "production" ? "refs/heads/codex/feature" : "refs/heads/main" }, { ref: "refs/heads/develop" },
      { ref: "refs/tags/main" }, { event: "pull_request" }, { event: "push" }, { target: "unknown" },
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
  const baseline = await smokeCloudRelease("production", undefined, fetcher);
  assert.deepEqual(baseline, { url: secrets.SUPABASE_URL, publishableKey: secrets.SUPABASE_PUBLISHABLE_KEY });
  wrongKey = true; await assert.rejects(smokeCloudRelease("production", undefined, fetcher, baseline)); wrongKey = false;
  wrongKey = true; await assert.rejects(smokeCloudRelease("production", path, fetcher)); wrongKey = false;
  css = "https://foreign.invalid/leak.css"; await assert.rejects(smokeCloudRelease("production", path, fetcher)); css = "/assets/login.css";
  expose = true; await assert.rejects(smokeCloudRelease("production", path, fetcher)); expose = false;
  protectedStatus = 200; await assert.rejects(smokeCloudRelease("production", path, fetcher)); protectedStatus = 401;
  originStatus = 200; await assert.rejects(smokeCloudRelease("production", path, fetcher));
}));

test("GitHub runs checks only and cannot upload to Cloudflare", async () => {
  const workflow = parse(await readFile(new URL("../.github/workflows/cloud-release.yml", import.meta.url), "utf8"));
  assert.deepEqual(workflow.on.push.branches, ["main"]);
  assert.deepEqual(workflow.on.pull_request.branches, ["main"]);
  assert.ok(Object.hasOwn(workflow.on, "workflow_dispatch"));
  assert.deepEqual(workflow.concurrency, { group: "cloud-checks-${{ github.event_name }}-${{ github.ref }}", "cancel-in-progress": true });
  assert.ok(!workflow.on.pull_request_target);
  assert.deepEqual(Object.keys(workflow.jobs).sort(), ["checks", "cloud"]);
  assert.equal(workflow.permissions.contents, "read");
  const applicationTests = workflow.jobs.checks.steps.find(step => step.id === "application_tests");
  assert.equal(applicationTests.shell, "bash", "GitHub bash uses pipefail so tee cannot hide test failures");
  assert.match(applicationTests.run, /^npm test 2>&1 \| tee /);
  const failedLog = workflow.jobs.checks.steps.find(step => step.with?.name?.startsWith("application-test-log-"));
  assert.equal(failedLog.if, "failure() && steps.application_tests.outcome == 'failure'");
  assert.equal(failedLog.with.path, "${{ runner.temp }}/novi-application-checks.log");
  const text = JSON.stringify(workflow);
  for (const forbidden of ["${{ secrets.", "wrangler deploy", "deploy-cloud.mjs preview", "deploy-cloud.mjs production", "id-token", "environment"])
    assert.ok(!text.includes(forbidden), `CI must not contain ${forbidden}`);
});

test("manual release context reserves production for main and excludes CI and develop", () => {
  assert.doesNotThrow(() => assertReleaseBranch("preview", "refs/heads/codex/search"));
  assert.doesNotThrow(() => assertReleaseBranch("production", "refs/heads/main"));
  for (const [target, ref] of [["preview", "refs/heads/main"], ["preview", "refs/heads/develop"], ["production", "refs/heads/codex/search"], ["production", "refs/tags/main"], ["preview", "HEAD"]])
    assert.throws(() => assertReleaseBranch(target, ref));
  for (const environment of [{ CI: "true" }, { GITHUB_ACTIONS: "true" }, { GITHUB_EVENT_NAME: "push" }, { CLOUDFLARE_ENV: "production" }])
    assert.throws(() => assertLocalRelease(environment));
  assert.doesNotThrow(() => assertLocalRelease({}));
});

for (const target of ["preview", "production"]) {
  test(`${target} code-only release preserves stored secrets without requiring a private file`, () => fixture(target, async ({ root, options, artifactDirectory }) => {
    const branch = options.ref.slice(11), sha = "d".repeat(40), commands = [];
    const baseline = { url: "https://shared.supabase.co", publishableKey: "fixture-public" };
    let smokeCalls = 0, failPreflight = false;
    const run = (command, args) => {
      commands.push([command, ...args]);
      if (command === "git") {
        if (args[0] === "symbolic-ref") return branch;
        if (args[0] === "rev-parse") return sha;
        if (args[0] === "ls-remote") return `${sha}\t${options.ref}`;
      }
      return "";
    };
    const smoke = async (actualTarget, path, _fetcher, expected) => {
      assert.equal(actualTarget, target); assert.equal(path, undefined);
      if (failPreflight) throw new Error("Unconfigured Worker");
      if (smokeCalls++) assert.deepEqual(expected, baseline);
      return baseline;
    };
    const config = { target, environment: {}, run, smoke, artifactDirectory, stateDirectory: join(root, "state") };
    await deployCloud(config);
    assert.equal(smokeCalls, 2, "check existing configuration before upload, then verify it is preserved");
    const upload = commands.find(c => c.includes("deploy"));
    assert.ok(upload.includes("--keep-vars"));
    assert.ok(!upload.includes("--secrets-file"));
    failPreflight = true; commands.length = 0;
    await assert.rejects(deployCloud(config), /existing Worker is not configured/);
    assert.ok(commands.every(c => c[0] === "git"), "an unconfigured Worker must fail before build or upload");
  }));

  test(`${target} manual release builds, verifies, uploads once, records and checks the pushed revision`, () => fixture(target, async ({ root, options, secrets, artifactDirectory }) => {
    const privateFile = join(root, "private.json");
    await writeFile(privateFile, JSON.stringify(secrets));
    const sha = "a".repeat(40), branch = options.ref.slice(11), commands = [];
    let changed = false, dirty = false, unpushed = false, failBuild = false, failSmoke = false, smokeCalls = 0;
    const run = (command, args) => {
      commands.push([command, ...args]);
      if (command === "git") {
        if (args[0] === "symbolic-ref") return branch;
        if (args[0] === "rev-parse") return changed && commands.some(c => c.includes("scripts/test-cloud-runtime.mjs")) ? "b".repeat(40) : sha;
        if (args[0] === "status") return dirty ? " M app/page.tsx" : "?? .vite/";
        if (args[0] === "ls-remote") return `${unpushed ? "c".repeat(40) : sha}\t${options.ref}`;
      }
      if (args[0] === "scripts/build-cloud.mjs" && failBuild) throw new Error("Build failed");
      return "";
    };
    const smoke = async (actualTarget, actualPath) => {
      smokeCalls++; assert.equal(actualTarget, target); assert.equal(actualPath, privateFile);
      if (failSmoke) throw new Error("Secret-valued smoke failure");
    };
    const config = { target, secretsFile: privateFile, environment: {}, run, smoke, artifactDirectory, stateDirectory: join(root, "state") };
    const result = await deployCloud(config);
    assert.equal(result.sha, sha);
    assert.equal(smokeCalls, 1);
    const uploads = commands.filter(c => c.includes("deploy"));
    assert.equal(uploads.length, 1);
    assert.ok(uploads[0].includes(join(artifactDirectory, "server/wrangler.json")));
    assert.ok(uploads[0].includes(privateFile));
    assert.ok(commands.findIndex(c => c.includes("scripts/test-cloud-runtime.mjs")) < commands.indexOf(uploads[0]));
    const receipt = JSON.parse(await readFile(join(root, "state", `last-${target}-release.json`), "utf8"));
    assert.equal(receipt.sha, sha); assert.equal(receipt.smokePassed, true);
    await assert.rejects(access(join(root, "state", "manual-cloud-release.lock")));
    for (const scenario of ["dirty", "unpushed", "changed", "build"]) {
      commands.length = 0;
      dirty = scenario === "dirty"; unpushed = scenario === "unpushed"; changed = scenario === "changed"; failBuild = scenario === "build";
      await assert.rejects(deployCloud(config));
      assert.ok(!commands.some(c => c.includes("deploy")), `${scenario} must fail before upload`);
    }
    dirty = unpushed = changed = failBuild = false;
    failSmoke = true;
    await assert.rejects(deployCloud(config), /Worker upload completed/);
    const failed = JSON.parse(await readFile(join(root, "state", `last-${target}-release.json`), "utf8"));
    assert.equal(failed.smokePassed, false);
  }));
}
