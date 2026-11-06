import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWebos, webosTargets } from "./build-webos.mjs";
import { assertLocalRelease } from "./deploy-cloud.mjs";
import { parseWebosReleaseArgs, webosReleasePlan } from "./webos-release-plan.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const repository = "ManneredZebra/Novi";
const api = `repos/${repository}`;

function run(command, ...args) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (result.error?.code === "ENOENT") throw new Error(`Install ${command} before running this command.`);
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args[0]} failed. Check authentication, access, and connectivity.`);
  }
  return result.stdout.trim();
}

function assertRevision(branch, sha) {
  const changes = run("git", "status", "--porcelain", "--untracked-files=normal");
  if (changes.split(/\r?\n/).some(line => line && line !== "?? .vite/")) {
    throw new Error("Commit or move unfinished changes before releasing.");
  }
  if (run("git", "symbolic-ref", "--short", "HEAD") !== branch || run("git", "rev-parse", "HEAD") !== sha) {
    throw new Error("The checkout changed during release.");
  }
  const remote = run("git", "ls-remote", "origin", `refs/heads/${branch}`);
  if (remote.split(/\s+/)[0] !== sha) throw new Error("Push the selected revision to origin before releasing.");
}

async function matchingBuild(sha, target, directory) {
  const receipt = await readFile(join(directory, "build-receipt.json"), "utf8").then(JSON.parse, () => null);
  if (receipt?.sourceRevision !== sha || receipt.sourceDirty !== false || receipt.target !== target ||
      receipt.origin !== webosTargets[target].origin || receipt.appId !== webosTargets[target].id ||
      !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(receipt.version) ||
      receipt.filename !== `${receipt.appId}_${receipt.version}_all.ipk`) return null;
  const path = join(directory, receipt.filename);
  const bytes = await readFile(path).catch(() => null);
  if (!bytes || createHash("sha256").update(bytes).digest("hex") !== receipt.sha256) return null;
  return { path, receipt };
}

function tagCommit(tag) {
  const ref = `refs/tags/${tag}`;
  const refs = run("git", "ls-remote", "origin", ref, `${ref}^{}`).split(/\r?\n/).map(line => line.split("\t"));
  return (refs.find(([, name]) => name === `${ref}^{}`) || refs.find(([, name]) => name === ref))?.[0];
}

function findRelease(tag) {
  const pages = JSON.parse(run("gh", "api", "--paginate", "--slurp", `${api}/releases?per_page=100`));
  return pages.flat().find(release => release.tag_name === tag);
}

async function publish({ tag, sha, path, receipt, scratch, branch, channel, prerelease }) {
  let commit = tagCommit(tag);
  if (commit && commit !== sha) throw new Error(`${tag} already points to another commit. Bump the version.`);
  let release = findRelease(tag);
  if (!release) {
    const notes = join(scratch, "notes.md");
    await writeFile(notes, `Standalone webOS ${channel} build from commit \`${sha}\`.\n\nIPK SHA-256 \`${receipt.sha256}\`.\n`);
    run("gh", "release", "create", tag, "--repo", repository, "--target", sha,
      "--title", `Novi webOS ${channel} ${receipt.version}`, "--draft", `--prerelease=${prerelease}`, "--notes-file", notes);
    release = findRelease(tag);
  }
  if (!release || (!commit && release.target_commitish !== sha)) {
    throw new Error("The release draft does not target the selected commit.");
  }
  let asset = release.assets.find(entry => entry.name === receipt.filename);
  if (!asset && release.draft) {
    run("gh", "release", "upload", tag, path, "--repo", repository);
    release = findRelease(tag);
    asset = release?.assets.find(entry => entry.name === receipt.filename);
  }
  if (asset?.state !== "uploaded" || asset.digest !== `sha256:${receipt.sha256}`) {
    throw new Error("GitHub asset checksum differs or is unavailable. Review the release before retrying.");
  }
  if (release.draft) {
    assertRevision(branch, sha);
    commit = tagCommit(tag);
    if (!commit) {
      run("gh", "api", "--method", "POST", `${api}/git/refs`, "-f", `ref=refs/tags/${tag}`, "-f", `sha=${sha}`);
      commit = tagCommit(tag);
    }
    if (commit !== sha) throw new Error("GitHub tag does not match the selected commit.");
    run("gh", "release", "edit", tag, "--repo", repository, "--draft=false", `--prerelease=${prerelease}`);
  }
  const verified = findRelease(tag);
  if (!verified || verified.draft || verified.prerelease !== prerelease || tagCommit(tag) !== sha ||
      !verified.assets.some(entry => entry.name === receipt.filename && entry.state === "uploaded" &&
        entry.digest === `sha256:${receipt.sha256}`)) {
    throw new Error("GitHub release verification failed. Inspect the release before retrying.");
  }
  console.log(`Published and verified: ${verified.html_url}`);
}

async function main() {
  const { mode, target } = parseWebosReleaseArgs(process.argv.slice(2));
  assertLocalRelease(process.env);
  const remote = run("git", "remote", "get-url", "origin").replace(/\.git$/i, "").toLowerCase();
  if (!["https://github.com/manneredzebra/novi", "git@github.com:manneredzebra/novi", "ssh://git@github.com/manneredzebra/novi"].includes(remote)) {
    throw new Error("The origin remote must point to ManneredZebra/Novi.");
  }
  const branch = run("git", "symbolic-ref", "--short", "HEAD");
  webosReleasePlan({ target, mode, branch, version: "0.0.0" }); // Reject production publication from a feature branch before writes.
  const sha = run("git", "rev-parse", "HEAD");
  assertRevision(branch, sha);
  const directory = join(root, "dist-webos", target);
  await mkdir(directory, { recursive: true });
  const lock = join(directory, "release.lock");
  await mkdir(lock).catch(() => { throw new Error("Another webOS release is running or its lock needs review."); });
  try {
    const build = await matchingBuild(sha, target, directory) || await buildWebos(target);
    const verified = await matchingBuild(sha, target, directory);
    if (!verified || verified.receipt.sha256 !== build.receipt.sha256) {
      throw new Error("The packaged IPK does not match its build receipt.");
    }
    assertRevision(branch, sha);
    const { path, receipt } = verified;
    const plan = webosReleasePlan({ target, mode, branch, version: receipt.version });
    const { tag } = plan;
    console.log(`${tag} from ${branch} at ${sha}\nIPK: ${path}\nSHA-256: ${receipt.sha256}`);
    if (mode === "--publish") {
      const scratch = await mkdtemp(join(lock, "publish-"));
      try {
        await publish({ ...plan, tag, sha, path, receipt, scratch, branch });
      } finally {
        await unlink(join(scratch, "notes.md")).catch(() => {});
        await rmdir(scratch);
      }
    }
  } finally {
    await rmdir(lock);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
