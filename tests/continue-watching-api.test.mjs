import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalD1 } from "../services/local-d1.mjs";

test("Continue Watching dismissal is authenticated, account-scoped and does not modify progress", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-continue-")), database = createLocalD1(join(root, "test.sqlite3"));
  const previous = process.env.NOVI_AUTH_DISABLED_FOR_TESTS;
  process.env.NOVI_AUTH_DISABLED_FOR_TESTS = "1";
  try {
    const { default: worker } = await import("../dist/server/index.js?continue-actions");
    const request = (path, body) => worker.fetch(new Request(`http://localhost${path}`, { method: body ? "PUT" : "GET", headers: body ? { "content-type": "application/json" } : {}, ...(body ? { body: JSON.stringify(body) } : {}) }), { DB: database, ASSETS: { fetch: async () => new Response("", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
    const progress = { key: "movie:404", tvdbId: 404, mediaType: "movie", name: "Keep my progress", playbackHref: "/watch/1/1", positionSeconds: 75, durationSeconds: 600, completed: false, watchedAt: "2026-10-27T01:00:00Z" };
    assert.equal((await request("/api/v1/playback/progress", progress)).status, 200);
    assert.deepEqual((await (await request("/api/v1/continue-watching")).json()).dismissals, {});
    const target = { mediaType: "movie", tvdbId: 404, expectedUserId: "local-owner" };
    assert.equal((await request("/api/v1/continue-watching", { ...target, expectedUserId: "another-user" })).status, 409);
    assert.equal((await request("/api/v1/continue-watching", { ...target, tvdbId: -1 })).status, 400);
    assert.equal((await request("/api/v1/continue-watching", { ...target, userId: "another-user" })).status, 400);
    const saved = await request("/api/v1/continue-watching", target);
    assert.equal(saved.status, 200); assert.match(saved.headers.get("cache-control"), /private.*no-store/);
    assert.ok((await saved.json()).dismissals["movie:404"]);
    assert.ok((await (await request("/api/v1/continue-watching")).json()).dismissals["movie:404"]);
    const items = (await (await request("/api/v1/playback/progress")).json()).items;
    assert.equal(items[0].positionSeconds, 75); assert.equal(items[0].completed, false);
  } finally {
    if (previous === undefined) delete process.env.NOVI_AUTH_DISABLED_FOR_TESTS; else process.env.NOVI_AUTH_DISABLED_FOR_TESTS = previous;
    database.close(); await rm(root, { recursive: true, force: true });
  }
});
