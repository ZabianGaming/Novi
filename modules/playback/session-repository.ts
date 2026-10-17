import { ensureNoviSchema } from "../persistence.ts";
import { deviceId, itemId, sessionId, sourceId, transcodeJobId } from "../domain/ids.ts";
import type { PlaybackPlan } from "./plan-types.ts";
import type { PlaybackSession, PlaybackSessionState } from "./session-types.ts";
import { setMetric } from "../observability/metrics.ts";

interface SessionRow { id: string; userId: string; deviceId: string; itemId: string; sourceId: string; planJson: string; sourceHandleId: string | null; transcodeJobId: string | null; tokenRevision: number; state: PlaybackSessionState; positionSeconds: number; clientSequence: number; failureCode: string | null; lastHeartbeatAt: string; createdAt: string; updatedAt: string; endedAt: string | null }
const SELECT = "SELECT id, user_id AS userId, device_id AS deviceId, item_id AS itemId, source_id AS sourceId, plan_json AS planJson, source_handle_id AS sourceHandleId, transcode_job_id AS transcodeJobId, token_revision AS tokenRevision, state, position_seconds AS positionSeconds, client_sequence AS clientSequence, failure_code AS failureCode, last_heartbeat_at AS lastHeartbeatAt, created_at AS createdAt, updated_at AS updatedAt, ended_at AS endedAt FROM playback_sessions";
const TERMINAL: PlaybackSessionState[] = ["stopped", "completed", "failed", "expired"];
const TRANSITIONS: Record<PlaybackSessionState, PlaybackSessionState[]> = {
  created: ["opening", "ready", "failed", "stopped", "expired"], opening: ["ready", "failed", "stopped", "expired"],
  ready: ["playing", "paused", "failed", "stopped", "expired"], playing: ["paused", "stopped", "completed", "failed", "expired"],
  paused: ["playing", "stopped", "completed", "failed", "expired"], stopped: [], completed: [], failed: [], expired: [],
};

export class D1PlaybackSessionRepository {
  private readonly database: D1Database;
  constructor(database: D1Database) { this.database = database; }
  async create(input: { id: string; userId: string; deviceId: string; itemId: string; sourceId: string; plan: PlaybackPlan; positionSeconds: number }) {
    await ensureNoviSchema(this.database); const stamp = new Date().toISOString();
    await this.database.prepare(`INSERT INTO playback_sessions (id, user_id, device_id, item_id, source_id, plan_json, plan_signature, state, position_seconds, client_sequence, last_heartbeat_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'created', ?, 0, ?, ?, ?)`)
      .bind(sessionId(input.id), input.userId, deviceId(input.deviceId), itemId(input.itemId), sourceId(input.sourceId), JSON.stringify(input.plan), input.plan.signature, Math.max(0, input.positionSeconds), stamp, stamp, stamp).run();
    await this.refreshActiveMetric();
    return this.get(input.id, input.userId);
  }
  async get(id: string, userId?: string) {
    await ensureNoviSchema(this.database); const row = await this.database.prepare(`${SELECT} WHERE id = ?${userId ? " AND user_id = ?" : ""}`).bind(...(userId ? [sessionId(id), userId] : [sessionId(id)])).first<SessionRow>(); return row ? map(row) : null;
  }
  async transition(id: string, userId: string, next: PlaybackSessionState, failureCode: string | null = null) {
    const current = await this.get(id, userId); if (!current) return null;
    if (current.state === next) return current;
    if (!TRANSITIONS[current.state].includes(next)) throw new InvalidSessionTransitionError(current.state, next);
    const stamp = new Date().toISOString(); const ended = TERMINAL.includes(next) ? stamp : null;
    await this.database.prepare("UPDATE playback_sessions SET state = ?, failure_code = ?, ended_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND state = ?").bind(next, failureCode, ended, stamp, current.id, userId, current.state).run();
    if (TERMINAL.includes(next)) await this.refreshActiveMetric();
    return this.get(id, userId);
  }
  async heartbeat(id: string, userId: string, input: { sequence: number; positionSeconds: number; paused: boolean }) {
    const current = await this.get(id, userId); if (!current || TERMINAL.includes(current.state) || input.sequence <= current.clientSequence) return current;
    const next: PlaybackSessionState = input.paused ? "paused" : "playing";
    if (current.state !== next && !TRANSITIONS[current.state].includes(next)) throw new InvalidSessionTransitionError(current.state, next);
    const stamp = new Date().toISOString();
    // Sequence, not position, establishes freshness. A newer heartbeat may be a
    // deliberate seek or rewind and therefore must be allowed to move backward.
    await this.database.prepare("UPDATE playback_sessions SET state = ?, position_seconds = ?, client_sequence = ?, last_heartbeat_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND client_sequence < ?").bind(next, Math.max(0, input.positionSeconds), input.sequence, stamp, stamp, current.id, userId, input.sequence).run();
    return this.get(id, userId);
  }
  async rotateToken(id: string, userId: string) {
    const stamp = new Date().toISOString();
    const result = await this.database.prepare("UPDATE playback_sessions SET token_revision = token_revision + 1, updated_at = ? WHERE id = ? AND user_id = ? AND state IN ('created','opening','ready','playing','paused')").bind(stamp, sessionId(id), userId).run();
    return Number(result.meta.changes ?? 0) === 1 ? this.get(id, userId) : null;
  }
  async attachRuntimeResources(id: string, userId: string, input: { sourceHandleId: string; transcodeJobId: string }) { const stamp = new Date().toISOString(); await this.database.prepare("UPDATE playback_sessions SET source_handle_id = ?, transcode_job_id = ?, updated_at = ? WHERE id = ? AND user_id = ? AND state = 'opening'").bind(input.sourceHandleId, transcodeJobId(input.transcodeJobId), stamp, sessionId(id), userId).run(); return this.get(id, userId); }
  async expireStale(staleBefore: string) { const stamp = new Date().toISOString(); const result = await this.database.prepare("UPDATE playback_sessions SET state = 'expired', ended_at = ?, updated_at = ? WHERE state IN ('created','opening','ready','playing','paused') AND last_heartbeat_at < ?").bind(stamp, stamp, staleBefore).run(); await this.refreshActiveMetric(); return Number(result.meta.changes ?? 0); }
  private async refreshActiveMetric() { const row = await this.database.prepare("SELECT count(*) AS count FROM playback_sessions WHERE state IN ('created','opening','ready','playing','paused')").first<{ count: number }>(); setMetric("playback_sessions_active", Number(row?.count ?? 0)); }
}

export class InvalidSessionTransitionError extends Error { constructor(from: string, to: string) { super(`Playback session cannot transition from ${from} to ${to}.`); this.name = "InvalidSessionTransitionError"; } }
function map(row: SessionRow): PlaybackSession { return { ...row, id: sessionId(row.id), deviceId: deviceId(row.deviceId), itemId: itemId(row.itemId), sourceId: sourceId(row.sourceId), transcodeJobId: row.transcodeJobId ? transcodeJobId(row.transcodeJobId) : null, plan: JSON.parse(row.planJson) as PlaybackPlan }; }
