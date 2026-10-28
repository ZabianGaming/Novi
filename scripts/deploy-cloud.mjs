import { spawnSync } from "node:child_process";
import { mkdir, readFile, rmdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertReleaseBranch, prepareCloudRelease } from "./cloud-release.mjs";
import { smokeCloudRelease } from "./smoke-cloud-release.mjs";

function execute(command, args, { capture = false, env = process.env } = {}) {
  const result = spawnSync(command, args, { env, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
  if (result.error || result.status !== 0) throw new Error(`Release command failed: ${command === process.execPath ? "node" : command}.`);
  return result.stdout?.trim() ?? "";
}

export function assertLocalRelease(environment) {
  if (environment.CI || environment.GITHUB_ACTIONS || environment.GITHUB_EVENT_NAME) throw new Error("Deploy from the local checkout; GitHub/CI deployment is disabled.");
  if (environment.CLOUDFLARE_ENV) throw new Error("Unset CLOUDFLARE_ENV; release targets are selected explicitly.");
}

/** Build and release a clean, pushed revision. The lock also protects the shared build output. */
export async function deployCloud({ target, secretsFile, environment = process.env, run = execute, smoke = smokeCloudRelease,
  artifactDirectory = "dist-cloud", stateDirectory = ".wrangler" }) {
  assertLocalRelease(environment);
  const branch = run("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], { capture: true });
  const ref = `refs/heads/${branch}`;
  assertReleaseBranch(target, ref);
  const sha = run("git", ["rev-parse", "HEAD"], { capture: true });
  const checkRevision = () => {
    if (run("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], { capture: true }) !== branch
      || run("git", ["rev-parse", "HEAD"], { capture: true }) !== sha) throw new Error("Checkout changed during release; restart from the intended revision.");
    // .vite is existing local Vite scratch output, never an application input.
    const changes = run("git", ["status", "--porcelain", "--untracked-files=normal"], { capture: true });
    if (changes.split(/\r?\n/).some(line => line && line !== "?? .vite/")) throw new Error("Commit or preserve unfinished files outside this checkout before releasing.");
    const remote = run("git", ["ls-remote", "--exit-code", "origin", ref], { capture: true });
    if (remote.split(/\s+/)[0] !== sha) throw new Error("Push this exact revision to origin before releasing.");
  };
  checkRevision();
  // Existing Worker secrets/vars are the default. A file is only an explicit
  // setup/configuration change, never a prerequisite for a code-only release.
  const privateFile = secretsFile ? resolve(secretsFile) : undefined;
  let secretsJson;
  if (privateFile) {
    try { secretsJson = await readFile(privateFile, "utf8"); } catch { throw new Error("The explicitly supplied deployment secrets file is unavailable."); }
  }
  let baseline;
  if (!privateFile) {
    try { baseline = await smoke(target); }
    catch { throw new Error("The existing Worker is not configured or failed preflight. Configure that Worker before a code-only release."); }
  }
  const state = resolve(stateDirectory), lock = join(state, "manual-cloud-release.lock");
  await mkdir(state, { recursive: true });
  try { await mkdir(lock); } catch { throw new Error("A local release is already running, or its lock needs operator review."); }
  let uploaded = false;
  const env = { ...environment, WRANGLER_LOG_PATH: join(state, "manual-cloud-release.log"), CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false" };
  const node = (args) => run(process.execPath, args, { env });
  try {
    node(["scripts/build-cloud.mjs", target]);
    const release = await prepareCloudRelease({ target, ref, secretsJson, artifactDirectory });
    node(["scripts/test-cloud-runtime.mjs", target]);
    checkRevision();
    if (privateFile && await readFile(privateFile, "utf8") !== secretsJson) throw new Error("Deployment secrets changed during release; restart validation.");
    node(["node_modules/wrangler/bin/wrangler.js", "deploy", "--config", join(artifactDirectory, "server/wrangler.json"),
      "--keep-vars", ...(privateFile ? ["--secrets-file", privateFile] : []), "--message", `Novi ${branch} ${sha}`]);
    uploaded = true;
    await writeFile(join(state, `last-${target}-release.json`), JSON.stringify({ target, branch, sha, publicUrl: release.publicUrl, smokePassed: false, deployedAt: new Date().toISOString() }, null, 2));
    await smoke(target, privateFile, undefined, baseline);
    await writeFile(join(state, `last-${target}-release.json`), JSON.stringify({ target, branch, sha, publicUrl: release.publicUrl, smokePassed: true, deployedAt: new Date().toISOString() }, null, 2));
    return { ...release, sha, branch };
  } catch (error) {
    if (uploaded) throw new Error("Worker upload completed, but hosted verification or release recording failed. Inspect the Worker before retrying or rolling back.", { cause: error });
    throw error;
  } finally {
    // Exact directory created above; never remove the caller's state directory.
    await rmdir(lock);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length < 3 || process.argv.length > 4) throw new Error("Usage: npm run deploy:cloud -- preview|production [private-secrets.json]");
    const result = await deployCloud({ target: process.argv[2], secretsFile: process.argv[3] });
    console.log(`Released ${result.sha} from ${result.branch} to ${result.publicUrl}; hosted smoke checks passed.`);
  } catch (error) {
    // Provider responses/assertions can contain credentials: show only our fixed messages.
    console.error(error instanceof Error && (error.message.startsWith("Worker upload completed") || error.message.startsWith("The existing Worker")) ? error.message
      : "Local cloud release failed. Check clean/pushed branch, existing Worker configuration, build/runtime output and Wrangler authentication. No secret values are shown.");
    process.exitCode = 1;
  }
}
