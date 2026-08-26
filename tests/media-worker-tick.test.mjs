import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const workerScript = fileURLToPath(new URL("../services/media-worker.mjs", import.meta.url));

/**
 * The whole point of the tick is that library downloads keep moving with no
 * browser open, so this test starts the real worker against a stand-in web app
 * and watches it call in unprompted.
 */
test("the media worker drives the acquisition queue with no browser involved", async () => {
  const hits = [];
  const app = createServer((request, response) => {
    hits.push({ url: request.url, method: request.method, auth: request.headers.authorization });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ reconciled: 0, advanced: 0, active: 0, failed: 0 }));
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const appPort = app.address().port;
  const root = await mkdtemp(join(tmpdir(), "novi-tick-"));

  const worker = spawn(process.execPath, [workerScript], {
    env: {
      ...process.env, NOVI_LIBRARY_ROOT: root, NOVI_MEDIA_WORKER_PORT: "0",
      NOVI_MEDIA_WORKER_TOKEN: "probe-token", NOVI_APP_URL: `http://127.0.0.1:${appPort}`,
      NOVI_ACQUISITION_TICK_MS: "300",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  worker.stderr.on("data", (chunk) => { stderr += chunk; });

  try {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const acquisitionHits = hits.filter((hit) => hit.url === "/api/v1/acquisition/tick");
    const taskHits = hits.filter((hit) => hit.url === "/api/v1/internal/tasks/tick");
    assert.ok(acquisitionHits.length >= 3, `expected repeated acquisition ticks, saw ${acquisitionHits.length}. stderr: ${stderr.slice(0, 300)}`);
    assert.ok(taskHits.length >= 1, "the same long-lived worker also drives the durable task host");
    assert.ok(hits.every((hit) => hit.method === "POST"), "every worker heartbeat uses POST");
    assert.ok(hits.every((hit) => hit.auth === "Bearer probe-token"), "every tick carries the media worker token");
  } finally {
    worker.kill("SIGTERM");
    app.close();
    await rm(root, { recursive: true, force: true });
  }
});
