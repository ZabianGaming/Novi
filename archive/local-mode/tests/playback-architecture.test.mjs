import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLocalD1 } from "../services/local-d1.mjs";
import { ensureNoviSchema } from "../modules/persistence.ts";
import { conservativeWebProfile } from "../modules/devices/profiles.ts";
import { planPlayback, PlaybackPlanningError } from "../modules/playback/planner.ts";
import { D1PlaybackSessionRepository, InvalidSessionTransitionError } from "../modules/playback/session-repository.ts";
import { issuePlaybackToken, verifyPlaybackToken } from "../modules/playback/tokens.ts";
import { D1TranscodeRepository } from "../modules/playback/transcode-repository.ts";

function source(overrides = {}) { return { id: "source_local_one", itemId: "item_movie_tvdb_1", provider: "local", protocol: "file", displayName: "Movie", container: "mp4", size: 1_000, durationSeconds: 120, overallBitRate: 1_000_000, seekable: true, requiresOpening: false, supportsRange: true, available: true, fingerprint: "source-fingerprint", probeVersion: 1, streams: [{ id: "video", sourceId: "source_local_one", index: 0, type: "video", codec: "h264", profile: null, level: null, bitRate: 800_000, bitDepth: 8, width: 1280, height: 720, frameRate: 24, channels: null, sampleRate: null, language: null, title: null, isDefault: true, isForced: false, isHearingImpaired: false, isAttachment: false }, { id: "audio", sourceId: "source_local_one", index: 1, type: "audio", codec: "aac", profile: null, level: null, bitRate: 128_000, bitDepth: null, width: null, height: null, frameRate: null, channels: 2, sampleRate: 48_000, language: "eng", title: null, isDefault: true, isForced: false, isHearingImpaired: false, isAttachment: false }], ...overrides } }

test("deterministic playback planning chooses direct play and stable signatures", async () => {
  const profile = conservativeWebProfile("device_web_one");
  const first = await planPlayback(source(), profile); const second = await planPlayback(source(), profile);
  assert.equal(first.method, "direct-play"); assert.equal(first.signature, second.signature);
  assert.notEqual(first.signature, (await planPlayback(source({ fingerprint: "changed" }), profile)).signature);
});

test("an unprobed video source transcodes instead of copying unknown codecs", async () => {
  const plan = await planPlayback(source({ container: "mkv", streams: [] }), conservativeWebProfile("device_web_one"));
  assert.equal(plan.method, "video-transcode");
  assert.equal(plan.video.action, "transcode");
  assert.equal(plan.audio.action, "transcode");
  assert.equal(plan.renditions.length, 1, "unknown media should not fan out into an expensive adaptive ladder");
  assert.ok(plan.reasons.some((reason) => reason.code === "media-probe-incomplete"));
});

test("a probed 4K HEVC TorBox source becomes one device-bounded H264 rendition", async () => {
  const hevc = { ...source().streams[0], codec: "hevc", width: 3840, height: 1608, bitRate: null };
  const surround = { ...source().streams[1], channels: 6 };
  const plan = await planPlayback(source({ provider: "torbox", container: "mkv", overallBitRate: 6_400_000, streams: [hevc, surround] }), conservativeWebProfile("device_web_one"), {}, { adaptiveHls: false });
  assert.equal(plan.method, "video-transcode");
  assert.equal(plan.video.codec, "h264");
  assert.equal(plan.audio.codec, "aac");
  assert.deepEqual(plan.renditions.map(({ width, height }) => ({ width, height })), [{ width: 1920, height: 804 }]);
  assert.equal(plan.renditions[0].bitRate, 8_000_000);
  assert.ok(plan.reasons.some((reason) => reason.code === "selected-video-stream-unsupported"));
});

test("transcoding policy fails with a stable reason instead of silently violating policy", async () => {
  const profile = conservativeWebProfile("device_web_one");
  await assert.rejects(planPlayback(source({ container: "mkv", streams: [{ ...source().streams[0], codec: "hevc" }] }), profile, { allowTranscoding: false, allowRemux: false }), (error) => error instanceof PlaybackPlanningError && error.reasons.some((reason) => reason.code === "transcoding-disabled-by-user-policy"));
});

test("playback tokens are scoped, signed, and reject another session", async () => {
  const token = await issuePlaybackToken("session_one", "user-one", 60);
  assert.equal((await verifyPlaybackToken(token, "session_one"))?.userId, "user-one");
  assert.equal(await verifyPlaybackToken(token, "session_two"), null);
  assert.equal(await verifyPlaybackToken(`${token}tampered`, "session_one"), null);
});

test("session heartbeats are monotonic and terminal sessions cannot be revived", async () => {
  const root = await mkdtemp(join(tmpdir(), "novi-sessions-")); const database = createLocalD1(join(root, "novi.sqlite3"));
  try {
    await ensureNoviSchema(database); const stamp = new Date().toISOString();
    await database.prepare("INSERT INTO library_items (id, kind, preferred_title, sort_title, state, metadata_revision, created_at, updated_at) VALUES ('item_movie_tvdb_1','movie','Movie','movie','active',1,?,?)").bind(stamp, stamp).run();
    await database.prepare("INSERT INTO media_sources (id,item_id,provider,provider_key,protocol,display_name,seekable,requires_opening,supports_range,available,fingerprint,probe_version,created_at,updated_at) VALUES ('source_local_one','item_movie_tvdb_1','local','file','file','Movie',1,0,1,1,'fingerprint',1,?,?)").bind(stamp, stamp).run();
    await database.prepare("INSERT INTO devices (id,user_id,name,client,client_version,profile_json,profile_version,last_seen_at,created_at,updated_at) VALUES ('device_web_one','user','Web','Novi','1','{}',1,?,?,?)").bind(stamp, stamp, stamp).run();
    const plan = await planPlayback(source(), conservativeWebProfile("device_web_one")); const repository = new D1PlaybackSessionRepository(database);
    await repository.create({ id: "session_one", userId: "user", deviceId: "device_web_one", itemId: "item_movie_tvdb_1", sourceId: "source_local_one", plan, positionSeconds: 0 });
    const rotated=await repository.rotateToken("session_one","user");assert.equal(rotated.tokenRevision,2);
    const transcodes = new D1TranscodeRepository(database);
    await transcodes.subscribe({ id: "transcode_one", signature: plan.signature, sourceId: "source_local_one", sessionId: "session_one", state: "running", weight: 1, plan: { format: "hls" } });
    assert.equal((await transcodes.getBySignature(plan.signature)).subscribers, 1);
    await transcodes.observe(plan.signature, { id: "worker_transcode_one", state: "completed", diagnostic: "done" });
    assert.equal((await transcodes.getBySignature(plan.signature)).state, "completed");
    await transcodes.release("session_one");
    assert.equal((await transcodes.getBySignature(plan.signature)).subscribers, 0);
    await repository.transition("session_one", "user", "opening"); await repository.transition("session_one", "user", "ready"); await repository.transition("session_one", "user", "playing");
    await repository.heartbeat("session_one", "user", { sequence: 2, positionSeconds: 20, paused: false });
    await repository.heartbeat("session_one", "user", { sequence: 1, positionSeconds: 5, paused: false });
    assert.equal((await repository.get("session_one", "user")).positionSeconds, 20);
    await repository.heartbeat("session_one", "user", { sequence: 3, positionSeconds: 8, paused: false });
    assert.equal((await repository.get("session_one", "user")).positionSeconds, 8);
    await repository.transition("session_one", "user", "stopped");
    assert.equal((await repository.heartbeat("session_one", "user", { sequence: 4, positionSeconds: 30, paused: false })).state, "stopped");
    await assert.rejects(repository.transition("session_one", "user", "playing"), InvalidSessionTransitionError);
  } finally { database.close(); await rm(root, { recursive: true, force: true }); }
});
