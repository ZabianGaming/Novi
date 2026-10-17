import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureLocalSessionIdentity, attachLocalSessionResources, getLocalSessionResources } from "../modules/playback/local-runtime-resources.ts";
import { D1TranscodeRepository } from "../modules/playback/transcode-repository.ts";
import { D1PlaybackSessionRepository } from "../modules/playback/session-repository.ts";

test("worker-only session identities support local transcode foreign keys without copying cloud authority", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-runtime-projection-"));
  const database = createLocalD1(join(root, "runtime.sqlite3"));
  const stamp = new Date().toISOString();
  const session = { id: "session_cloud_runtime", userId: "user", deviceId: "device_worker", itemId: "item_movie_1", sourceId: "source_torbox_1_1", plan: { method: "remux", signature: "authoritative-cloud-plan" }, state: "opening", positionSeconds: 42, clientSequence: 12, lastHeartbeatAt: stamp, createdAt: stamp, updatedAt: stamp };
  try {
    await ensureLocalSessionIdentity(database, session);
    await new D1TranscodeRepository(database).subscribe({ id: "transcode_worker", signature: session.plan.signature, sourceId: session.sourceId, sessionId: session.id, state: "running", weight: 1, plan: { format: "hls" } });
    await attachLocalSessionResources(database, session, { sourceHandleId: "handle_worker", transcodeJobId: "transcode_worker" });
    assert.deepEqual(await getLocalSessionResources(database, session.id, session.userId), { sourceHandleId: "handle_worker", transcodeJobId: "transcode_worker" });
    assert.equal(await getLocalSessionResources(database, session.id, "different-user"), null);
    await assert.rejects(ensureLocalSessionIdentity(database, { ...session, userId: "different-user" }), /another playback authority/);
    const projection = await database.prepare("SELECT plan_json,plan_signature,position_seconds,client_sequence FROM playback_sessions WHERE id=?").bind(session.id).first();
    assert.deepEqual(JSON.parse(projection.plan_json), {});
    assert.equal(projection.plan_signature, `cloud-runtime:${JSON.stringify([process.env.NOVI_SERVER_ID?.trim() || "local-worker", session.userId, session.id])}`);
    assert.equal(projection.position_seconds, 0);
    assert.equal(projection.client_sequence, 0);
    assert.equal((await new D1TranscodeRepository(database).getBySignature(session.plan.signature)).subscribers, 1);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});

test("expiry returns only sessions actually expired and never revives a terminal session", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-expiry-boundary-"));
  const database = createLocalD1(join(root, "runtime.sqlite3"));
  const sessions = new D1PlaybackSessionRepository(database);
  const plan = { method: "direct-play", signature: "test", sourceId: "source_one", deviceProfileId: "device_one" };
  try {
    for (const id of ["session_stale", "session_fresh", "session_stopped"]) {
      await sessions.create({ id, userId: "user", deviceId: "device_one", itemId: "item_one", sourceId: "source_one", plan, positionSeconds: 0 });
      await sessions.transition(id, "user", "ready");
    }
    await sessions.transition("session_stopped", "user", "stopped");
    await database.prepare("UPDATE playback_sessions SET last_heartbeat_at='2000-01-01T00:00:00.000Z' WHERE id IN ('session_stale','session_stopped')").run();
    assert.deepEqual((await sessions.expireStaleSessions(new Date(Date.now() - 90_000).toISOString())).map(row => row.id), ["session_stale"]);
    assert.equal((await sessions.get("session_fresh", "user")).state, "ready");
    assert.equal((await sessions.heartbeat("session_stale", "user", { sequence: 99, positionSeconds: 60, paused: false })).state, "expired");
    assert.equal((await sessions.get("session_stopped", "user")).state, "stopped");
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});
