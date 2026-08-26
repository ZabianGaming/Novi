import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { safeRelativePath } from "../services/library-path.mjs";

const workerScript = fileURLToPath(new URL("../services/media-worker.mjs", import.meta.url));

const root = resolve("/srv/novi");

test("a rendered relative path resolves under the library root", () => {
  assert.equal(safeRelativePath("movies/Dune (2021)/Dune (2021).mkv", root), resolve(root, "movies/Dune (2021)/Dune (2021).mkv"));
});

test("traversal is refused even though the web app already validated it", () => {
  assert.equal(safeRelativePath("../../etc/passwd", root), null);
  assert.equal(safeRelativePath("movies/../../etc/passwd", root), null);
});

test("an absolute path is refused", () => {
  assert.equal(safeRelativePath("/etc/passwd", root), null);
});

test("an empty or non-string path is refused", () => {
  assert.equal(safeRelativePath("", root), null);
  assert.equal(safeRelativePath(null, root), null);
  assert.equal(safeRelativePath(42, root), null);
});

test("a path that merely shares a prefix with the root is refused", () => {
  assert.equal(safeRelativePath("../novi-other/file.mkv", root), null);
});


/** Availability must come from the filesystem, not from Novi's own records. */
test("asset verification reports what is really on disk", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-verify-"));
  const presentId = "33333333-3333-4333-8333-333333333333";
  const absentId = "44444444-4444-4444-8444-444444444444";
  const relativePath = "movies/Fixture (2026)/Fixture (2026).mkv";
  await mkdir(join(root, ".novi-jobs"), { recursive: true });
  await mkdir(join(root, "movies", "Fixture (2026)"), { recursive: true });
  await writeFile(join(root, relativePath), "0123456789");
  await writeFile(join(root, ".novi-jobs", `${presentId}.json`), JSON.stringify({ id: presentId, state: "stored", mediaType: "movie", tvdbId: 1, fileName: "Fixture (2026).mkv", relativePath }));
  await writeFile(join(root, ".novi-jobs", `${absentId}.json`), JSON.stringify({ id: absentId, state: "stored", mediaType: "movie", tvdbId: 2, fileName: "Gone.mkv", relativePath: "movies/Gone (2026)/Gone (2026).mkv" }));

  const port = 3187;
  const worker = spawn(process.execPath, [workerScript], {
    env: { ...process.env, NOVI_LIBRARY_ROOT: root, NOVI_MEDIA_WORKER_PORT: String(port), NOVI_MEDIA_WORKER_TOKEN: "verify-token", NOVI_APP_URL: "http://127.0.0.1:1", NOVI_ACQUISITION_TICK_MS: "3600000" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  try {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      try { const probe = await fetch(`http://127.0.0.1:${port}/health`, { headers: { authorization: "Bearer verify-token" } }); if (probe.ok) break; } catch { /* still starting */ }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const response = await fetch(`http://127.0.0.1:${port}/v1/assets/verify`, {
      method: "POST", headers: { authorization: "Bearer verify-token", "content-type": "application/json" },
      body: JSON.stringify({ ids: [presentId, absentId] }),
    });
    assert.equal(response.status, 200);
    const { results } = await response.json();
    const byId = Object.fromEntries(results.map((result) => [result.id, result]));
    assert.equal(byId[presentId].exists, true);
    assert.equal(byId[presentId].size, 10);
    assert.equal(byId[absentId].exists, false);
    assert.equal(byId[absentId].size, null);
  } finally {
    worker.kill("SIGTERM");
    await rm(root, { recursive: true, force: true });
  }
});

test("configured media roots survive a worker restart without an acquisition tick", async () => {
  const workerRoot = await mkdtemp(join(tmpdir(), "novi-root-state-"));
  const movieRoot = await mkdtemp(join(tmpdir(), "novi-movie-root-"));
  const assetId = "55555555-5555-4555-8555-555555555555";
  const relativePath = "Avengers - Endgame (2019)/Avengers Endgame (2019).mkv";
  await mkdir(join(workerRoot, ".novi-jobs"), { recursive: true });
  await mkdir(join(movieRoot, "Avengers - Endgame (2019)"), { recursive: true });
  await writeFile(join(movieRoot, relativePath), "local-avengers-file");
  await writeFile(join(workerRoot, ".novi-jobs", `${assetId}.json`), JSON.stringify({ id: assetId, state: "stored", mediaType: "movie", tvdbId: 1, fileName: "Avengers Endgame (2019).mkv", relativePath }));
  const port = 3500 + Math.floor(Math.random() * 300);
  let worker = startWorker(workerRoot, port);
  try {
    await waitForWorker(port);
    const configured = await workerCall(port, "/v1/roots/configure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ roots: { movie: movieRoot, series: "", audiobook: "" } }) });
    assert.equal(configured.status, 200);
    await stopWorker(worker);

    worker = startWorker(workerRoot, port);
    await waitForWorker(port);
    const health = await (await workerCall(port, "/health")).json();
    assert.equal(health.roots.movie, movieRoot);
    const verified = await workerCall(port, "/v1/assets/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [assetId] }) });
    assert.equal(verified.status, 200);
    assert.equal((await verified.json()).results[0].exists, true);
  } finally {
    await stopWorker(worker);
    await rm(workerRoot, { recursive: true, force: true });
    await rm(movieRoot, { recursive: true, force: true });
  }
});

test("a configured staging directory survives a worker restart", async () => {
  const workerRoot = await mkdtemp(join(tmpdir(), "novi-root-state-"));
  const stagingRoot = await mkdtemp(join(tmpdir(), "novi-staging-root-"));
  const port = 4200 + Math.floor(Math.random() * 300);
  let worker = startWorker(workerRoot, port);
  try {
    await waitForWorker(port);
    const configured = await workerCall(port, "/v1/staging/configure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: stagingRoot }) });
    assert.equal(configured.status, 200);
    await stopWorker(worker);

    worker = startWorker(workerRoot, port);
    await waitForWorker(port);
    const health = await (await workerCall(port, "/health")).json();
    assert.equal(health.staging, stagingRoot);
  } finally {
    await stopWorker(worker);
    await rm(workerRoot, { recursive: true, force: true });
    await rm(stagingRoot, { recursive: true, force: true });
  }
});

test("local discovery adopts a matched movie even when stream probing is unavailable", async () => {
  const workerRoot = await mkdtemp(join(tmpdir(), "novi-root-state-"));
  const movieRoot = await mkdtemp(join(tmpdir(), "novi-movie-root-"));
  const relativePath = "Avengers - Endgame (2019)/Avengers Endgame (2019) - {IMAX} [DSNP][WEBDL-1080p][EAC3 Atmos 5.1][h264]-MZABI.mkv";
  await mkdir(join(movieRoot, "Avengers - Endgame (2019)"), { recursive: true });
  await writeFile(join(movieRoot, relativePath), "local-avengers-file");
  const port = 3800 + Math.floor(Math.random() * 300);
  const worker = startWorker(workerRoot, port, { NOVI_FFPROBE_PATH: "novi-missing-ffprobe" });
  try {
    await waitForWorker(port);
    const response = await workerCall(port, "/v1/library/discover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tvdbId: 1267, mediaType: "movie", title: "Avengers: Endgame", year: "2019", base: movieRoot }),
    });
    assert.equal(response.status, 200);
    const { matches } = await response.json();
    assert.equal(matches.length, 1);
    assert.equal(matches[0].relativePath, relativePath.split("\\").join("/"));
    assert.deepEqual(matches[0].probe.streams, []);
  } finally {
    await stopWorker(worker);
    await rm(workerRoot, { recursive: true, force: true });
    await rm(movieRoot, { recursive: true, force: true });
  }
});

function startWorker(libraryRoot, port, environment = {}) {
  return spawn(process.execPath, [workerScript], {
    env: { ...process.env, ...environment, NOVI_LIBRARY_ROOT: libraryRoot, NOVI_MEDIA_WORKER_PORT: String(port), NOVI_MEDIA_WORKER_TOKEN: "verify-token", NOVI_APP_URL: "http://127.0.0.1:1", NOVI_ACQUISITION_TICK_MS: "3600000" },
    stdio: "ignore",
  });
}
function workerCall(port, path, init = {}) { return fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { authorization: "Bearer verify-token", ...init.headers } }); }
async function waitForWorker(port) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { if ((await workerCall(port, "/health")).ok) return; } catch { /* still starting */ }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw new Error("media worker did not start");
}
async function stopWorker(worker) {
  if (!worker || worker.exitCode !== null) return;
  const exited = new Promise((resolveExit) => worker.once("exit", resolveExit));
  worker.kill("SIGTERM");
  await Promise.race([exited, new Promise((resolveWait) => setTimeout(resolveWait, 5_000))]);
  if (worker.exitCode === null) worker.kill("SIGKILL");
}
