import { deviceId, itemId, sessionId, sourceId } from "../domain/ids.ts";
import type { PlaybackPlan } from "./plan-types.ts";
import type { PlaybackSession, PlaybackSessionState } from "./session-types.ts";
import { setMetric } from "../observability/metrics.ts";
import { playbackRpc, mapCloudSession, type CloudSessionRow } from "./cloud-session-store.ts";
import { wakeBackgroundWork } from "../tasks/wake.ts";

const TERMINAL: PlaybackSessionState[] = ["stopped", "completed", "failed", "expired"];

/** Playback sessions in Supabase. The database argument is unused and goes in the final cleanup. */
export class D1PlaybackSessionRepository {
  constructor(_database?: D1Database) {}
  async create(input: { id: string; userId: string; deviceId: string; itemId: string; sourceId: string; plan: PlaybackPlan; positionSeconds: number }) {
    const row = await playbackRpc<CloudSessionRow | null>("novi_create_playback_session", { p_session: { id: sessionId(input.id), user_id: input.userId, device_id: deviceId(input.deviceId), item_id: itemId(input.itemId), source_id: sourceId(input.sourceId), plan_json: input.plan, plan_signature: input.plan.signature, position_seconds: Math.max(0, input.positionSeconds) } });
    await this.refreshActiveMetric();
    if (row) wakeBackgroundWork("tasks");
    return row ? mapCloudSession(row) : null;
  }
  async get(id: string, userId?: string) {
    const row = await playbackRpc<CloudSessionRow | null>("novi_get_playback_session", { p_id: sessionId(id), p_user_id: userId ?? null });
    return row ? mapCloudSession(row) : null;
  }
  async transition(id: string, userId: string, next: PlaybackSessionState, failureCode: string | null = null) {
    const session = await this.mutate(id, userId, "transition", { state: next, failure_code: failureCode });
    if (TERMINAL.includes(next)) await this.refreshActiveMetric();
    return session;
  }
  async heartbeat(id: string, userId: string, input: { sequence: number; positionSeconds: number; paused: boolean }, onIntroRetryDue?: (id: string, userId: string) => void) {
    return this.mutate(id, userId, "heartbeat",
      { sequence: input.sequence, position_seconds: Math.max(0, input.positionSeconds), paused: input.paused }, row => {
        if (!input.paused && row.state === "playing" && Number(row.client_sequence) === input.sequence &&
            row.next_intro_retry_at && Date.parse(row.next_intro_retry_at) <= Date.now()) onIntroRetryDue?.(row.id, row.user_id);
      });
  }
  async rotateToken(id: string, userId: string) { return this.mutate(id, userId, "rotate"); }
  async listRecent(limit = 100): Promise<PlaybackSession[]> { return this.list(null, limit); }
  async listStale(staleBefore: string): Promise<PlaybackSession[]> { return this.list(staleBefore, 10000); }
  async activeCount(): Promise<number> { return Number(await playbackRpc<number>("novi_active_playback_count")); }
  async expireStaleSessions(staleBefore: string): Promise<PlaybackSession[]> {
    const rows = await playbackRpc<CloudSessionRow[]>("novi_expire_playback_sessions", { p_stale_before: staleBefore });
    await this.refreshActiveMetric();
    return rows.map(mapCloudSession);
  }
  async expireStale(staleBefore: string) { return (await this.expireStaleSessions(staleBefore)).length; }
  private async refreshActiveMetric() { setMetric("playback_sessions_active", await this.activeCount()); }
  private async list(staleBefore: string | null, limit: number): Promise<PlaybackSession[]> {
    const rows = await playbackRpc<CloudSessionRow[]>("novi_list_playback_sessions", { p_stale_before: staleBefore, p_limit: Math.max(1, Math.min(10000, limit)) });
    return rows.map(mapCloudSession);
  }
  private async mutate(id: string, userId: string, action: string, input: Record<string, unknown> = {}, onRow?: (row: CloudSessionRow) => void): Promise<PlaybackSession | null> {
    const row = await playbackRpc<CloudSessionRow | { invalid_transition: true; from: string; to: string } | null>("novi_mutate_playback_session", { p_id: sessionId(id), p_user_id: userId, p_action: action, p_input: input });
    if (!row) return null;
    if ("invalid_transition" in row) throw new InvalidSessionTransitionError(row.from, row.to);
    onRow?.(row);
    wakeBackgroundWork("tasks");
    return mapCloudSession(row);
  }
}

export class InvalidSessionTransitionError extends Error { constructor(from: string, to: string) { super(`Playback session cannot transition from ${from} to ${to}.`); this.name = "InvalidSessionTransitionError"; } }
