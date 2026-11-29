import { ensureNoviSchema } from "../persistence.ts";
import { deviceId, itemId, sessionId, sourceId, transcodeJobId } from "../domain/ids.ts";
import type { PlaybackPlan } from "./plan-types.ts";
import type { PlaybackSession, PlaybackSessionState } from "./session-types.ts";
import { setMetric } from "../observability/metrics.ts";
import { PlaybackStorageError, cloudPlaybackEnabled, playbackRpc, mapCloudSession, type CloudSessionRow } from "./cloud-session-store.ts";
import { attachLocalSessionResources, getLocalSessionResources } from "./local-runtime-resources.ts";
import { wakeBackgroundWork } from "../tasks/wake.ts";

interface SessionRow { id: string; userId: string; deviceId: string; itemId: string; sourceId: string; planJson: string; sourceHandleId: string | null; transcodeJobId: string | null; tokenRevision: number; state: PlaybackSessionState; positionSeconds: number; clientSequence: number; failureCode: string | null; lastHeartbeatAt: string; createdAt: string; updatedAt: string; endedAt: string | null }
const SELECT = "SELECT id, user_id AS userId, device_id AS deviceId, item_id AS itemId, source_id AS sourceId, plan_json AS planJson, source_handle_id AS sourceHandleId, transcode_job_id AS transcodeJobId, token_revision AS tokenRevision, state, position_seconds AS positionSeconds, client_sequence AS clientSequence, failure_code AS failureCode, last_heartbeat_at AS lastHeartbeatAt, created_at AS createdAt, updated_at AS updatedAt, ended_at AS endedAt FROM playback_sessions";
const TERMINAL: PlaybackSessionState[] = ["stopped", "completed", "failed", "expired"];
const TRANSITIONS: Record<PlaybackSessionState, PlaybackSessionState[]> = {
  created: ["opening", "ready", "failed", "stopped", "expired"], opening: ["ready", "failed", "stopped", "expired"],
  ready: ["playing", "paused", "failed", "stopped", "expired"], playing: ["paused", "stopped", "completed", "failed", "expired"],
  paused: ["playing", "stopped", "completed", "failed", "expired"], stopped: [], completed: [], failed: [], expired: [],
};

export class D1PlaybackSessionRepository {
  private readonly binding?: D1Database;
  constructor(database?: D1Database) { this.binding = database; }
  private get database(): D1Database { if (!this.binding) throw new PlaybackStorageError(); return this.binding; }
  async create(input: { id: string; userId: string; deviceId: string; itemId: string; sourceId: string; plan: PlaybackPlan; positionSeconds: number }) {
    if (cloudPlaybackEnabled()) {
      const row = await playbackRpc<CloudSessionRow | null>("novi_create_playback_session", { p_session: { id: sessionId(input.id), user_id: input.userId, device_id: deviceId(input.deviceId), item_id: itemId(input.itemId), source_id: sourceId(input.sourceId), plan_json: input.plan, plan_signature: input.plan.signature, position_seconds: Math.max(0, input.positionSeconds) } });
      await this.refreshActiveMetric();
      if (row) wakeBackgroundWork("tasks");
      return row ? this.withResources(mapCloudSession(row)) : null;
    }
    await ensureNoviSchema(this.database); const stamp = new Date().toISOString();
    await this.database.prepare(`INSERT INTO playback_sessions (id, user_id, device_id, item_id, source_id, plan_json, plan_signature, state, position_seconds, client_sequence, last_heartbeat_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'created', ?, 0, ?, ?, ?)`)
      .bind(sessionId(input.id), input.userId, deviceId(input.deviceId), itemId(input.itemId), sourceId(input.sourceId), JSON.stringify(input.plan), input.plan.signature, Math.max(0, input.positionSeconds), stamp, stamp, stamp).run();
    await this.refreshActiveMetric();
    wakeBackgroundWork("tasks");
    return this.get(input.id, input.userId);
  }
  async get(id: string, userId?: string) {
    if (cloudPlaybackEnabled()) {
      const row = await playbackRpc<CloudSessionRow | null>("novi_get_playback_session", { p_id: sessionId(id), p_user_id: userId ?? null });
      return row ? this.withResources(mapCloudSession(row)) : null;
    }
    await ensureNoviSchema(this.database); const row = await this.database.prepare(`${SELECT} WHERE id = ?${userId ? " AND user_id = ?" : ""}`).bind(...(userId ? [sessionId(id), userId] : [sessionId(id)])).first<SessionRow>(); return row ? map(row) : null;
  }
  async transition(id: string, userId: string, next: PlaybackSessionState, failureCode: string | null = null) {
    if (cloudPlaybackEnabled()) {
      const session = await this.cloudMutate(id, userId, "transition", { state: next, failure_code: failureCode });
      if (TERMINAL.includes(next)) await this.refreshActiveMetric();
      return session;
    }
    const current = await this.get(id, userId); if (!current) return null;
    if (current.state === next) return current;
    if (!TRANSITIONS[current.state].includes(next)) throw new InvalidSessionTransitionError(current.state, next);
    const stamp = new Date().toISOString(); const ended = TERMINAL.includes(next) ? stamp : null;
    await this.database.prepare("UPDATE playback_sessions SET state = ?, failure_code = ?, ended_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND state = ?").bind(next, failureCode, ended, stamp, current.id, userId, current.state).run();
    if (TERMINAL.includes(next)) await this.refreshActiveMetric();
    wakeBackgroundWork("tasks");
    return this.get(id, userId);
  }
  async heartbeat(id: string, userId: string, input: { sequence: number; positionSeconds: number; paused: boolean }, onIntroRetryDue?: (id: string, userId: string) => void) {
    if (cloudPlaybackEnabled()) return this.cloudMutate(id, userId, "heartbeat",
      { sequence: input.sequence, position_seconds: Math.max(0, input.positionSeconds), paused: input.paused }, row => {
        if (!input.paused && row.state === "playing" && Number(row.client_sequence) === input.sequence &&
            row.next_intro_retry_at && Date.parse(row.next_intro_retry_at) <= Date.now()) onIntroRetryDue?.(row.id, row.user_id);
      });
    const current = await this.get(id, userId); if (!current || TERMINAL.includes(current.state) || input.sequence <= current.clientSequence) return current;
    const next: PlaybackSessionState = input.paused ? "paused" : "playing";
    if (current.state !== next && !TRANSITIONS[current.state].includes(next)) throw new InvalidSessionTransitionError(current.state, next);
    const stamp = new Date().toISOString();
    // Sequence, not position, establishes freshness. A newer heartbeat may be a
    // deliberate seek or rewind and therefore must be allowed to move backward.
    await this.database.prepare("UPDATE playback_sessions SET state = ?, position_seconds = ?, client_sequence = ?, last_heartbeat_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND client_sequence < ? AND state IN ('ready','playing','paused')").bind(next, Math.max(0, input.positionSeconds), input.sequence, stamp, stamp, current.id, userId, input.sequence).run();
    wakeBackgroundWork("tasks");
    return this.get(id, userId);
  }
  async rotateToken(id: string, userId: string) {
    if (cloudPlaybackEnabled()) return this.cloudMutate(id, userId, "rotate");
    const stamp = new Date().toISOString();
    const result = await this.database.prepare("UPDATE playback_sessions SET token_revision = token_revision + 1, updated_at = ? WHERE id = ? AND user_id = ? AND state IN ('created','opening','ready','playing','paused')").bind(stamp, sessionId(id), userId).run();
    return Number(result.meta.changes ?? 0) === 1 ? this.get(id, userId) : null;
  }
  async attachRuntimeResources(id: string, userId: string, input: { sourceHandleId: string; transcodeJobId: string }) {
    if (cloudPlaybackEnabled()) { const session = await this.get(id, userId); if (!session || session.state !== "opening") return session; await attachLocalSessionResources(this.database, session, input); return this.get(id, userId); }
    const stamp = new Date().toISOString(); await this.database.prepare("UPDATE playback_sessions SET source_handle_id = ?, transcode_job_id = ?, updated_at = ? WHERE id = ? AND user_id = ? AND state = 'opening'").bind(input.sourceHandleId, transcodeJobId(input.transcodeJobId), stamp, sessionId(id), userId).run(); return this.get(id, userId);
  }
  async listRecent(limit = 100): Promise<PlaybackSession[]> {
    if (cloudPlaybackEnabled()) return this.cloudList(null, limit);
    await ensureNoviSchema(this.database);
    return (await this.database.prepare(`${SELECT} ORDER BY updated_at DESC,id LIMIT ?`).bind(Math.max(1, Math.min(10000, limit))).all<SessionRow>()).results.map(map);
  }
  async listStale(staleBefore: string): Promise<PlaybackSession[]> {
    if (cloudPlaybackEnabled()) return this.cloudList(staleBefore, 10000);
    await ensureNoviSchema(this.database);
    return (await this.database.prepare(`${SELECT} WHERE state IN ('created','opening','ready','playing','paused') AND last_heartbeat_at < ?`).bind(staleBefore).all<SessionRow>()).results.map(map);
  }
  async activeCount(): Promise<number> {
    if (cloudPlaybackEnabled()) return Number(await playbackRpc<number>("novi_active_playback_count"));
    await ensureNoviSchema(this.database);
    const row = await this.database.prepare("SELECT count(*) AS count FROM playback_sessions WHERE state IN ('created','opening','ready','playing','paused')").first<{ count: number }>(); return Number(row?.count ?? 0);
  }
  async expireStaleSessions(staleBefore: string): Promise<PlaybackSession[]> {
    let sessions: PlaybackSession[];
    if (cloudPlaybackEnabled()) {
      const rows = await playbackRpc<CloudSessionRow[]>("novi_expire_playback_sessions", { p_stale_before: staleBefore });
      sessions = await Promise.all(rows.map((row) => this.withResources(mapCloudSession(row))));
    } else {
      await ensureNoviSchema(this.database); const stamp = new Date().toISOString();
      // RETURNING identifies exactly the rows this expiry changed, including a
      // racing heartbeat's final predicate check, before callers release handles.
      const result = await this.database.prepare("UPDATE playback_sessions SET state = 'expired', ended_at = ?, updated_at = ? WHERE state IN ('created','opening','ready','playing','paused') AND last_heartbeat_at < ? RETURNING id").bind(stamp, stamp, staleBefore).all<{ id: string }>();
      const rows = await Promise.all(result.results.map((row) => this.get(row.id)));
      sessions = rows.filter((row): row is PlaybackSession => row !== null);
    }
    await this.refreshActiveMetric(); return sessions;
  }
  async expireStale(staleBefore: string) { return (await this.expireStaleSessions(staleBefore)).length; }
  private async refreshActiveMetric() { setMetric("playback_sessions_active", await this.activeCount()); }
  private async withResources(session: PlaybackSession): Promise<PlaybackSession> {
    // Provider HLS may remux on TorBox, but never owns a local worker handle.
    if (session.plan.method === "direct-play" || session.plan.signature.startsWith("torbox-direct:")) return session;
    const resources = await getLocalSessionResources(this.database, session.id, session.userId);
    return resources ? { ...session, ...resources, transcodeJobId: resources.transcodeJobId ? transcodeJobId(resources.transcodeJobId) : null } : session;
  }
  private async cloudList(staleBefore: string | null, limit: number): Promise<PlaybackSession[]> {
    const rows = await playbackRpc<CloudSessionRow[]>("novi_list_playback_sessions", { p_stale_before: staleBefore, p_limit: Math.max(1, Math.min(10000, limit)) });
    return Promise.all(rows.map((row) => this.withResources(mapCloudSession(row))));
  }
  private async cloudMutate(id: string, userId: string, action: string, input: Record<string, unknown> = {}, onRow?: (row: CloudSessionRow) => void): Promise<PlaybackSession | null> {
    const row = await playbackRpc<CloudSessionRow | { invalid_transition: true; from: string; to: string } | null>("novi_mutate_playback_session", { p_id: sessionId(id), p_user_id: userId, p_action: action, p_input: input });
    if (!row) return null;
    if ("invalid_transition" in row) throw new InvalidSessionTransitionError(row.from, row.to);
    onRow?.(row);
    wakeBackgroundWork("tasks");
    return this.withResources(mapCloudSession(row));
  }
}

export class InvalidSessionTransitionError extends Error { constructor(from: string, to: string) { super(`Playback session cannot transition from ${from} to ${to}.`); this.name = "InvalidSessionTransitionError"; } }
function map(row: SessionRow): PlaybackSession { return { ...row, id: sessionId(row.id), deviceId: deviceId(row.deviceId), itemId: itemId(row.itemId), sourceId: sourceId(row.sourceId), transcodeJobId: row.transcodeJobId ? transcodeJobId(row.transcodeJobId) : null, plan: JSON.parse(row.planJson) as PlaybackPlan }; }
