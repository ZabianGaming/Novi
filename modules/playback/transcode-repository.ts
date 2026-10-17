import { ensureNoviSchema } from "../persistence.ts";
import { sessionId, sourceId, transcodeJobId } from "../domain/ids.ts";
import { setMetric } from "../observability/metrics.ts";
import { cloudPlaybackEnabled } from "./cloud-session-store.ts";
import { D1PlaybackSessionRepository } from "./session-repository.ts";
import { ensureLocalSessionIdentity } from "./local-runtime-resources.ts";

export const TRANSCODE_STATES = ["starting", "running", "completed", "failed", "stopped", "lost"] as const;
export type TranscodeState = typeof TRANSCODE_STATES[number];

interface TranscodeRow { id: string; workerJobId: string | null; planSignature: string; sourceId: string; state: TranscodeState; weight: number; planJson: string; artifactPrefix: string | null; diagnostic: string | null; workerHeartbeatAt: string | null; startedAt: string | null; completedAt: string | null; createdAt: string; updatedAt: string; subscribers: number }

export class D1TranscodeRepository {
  private readonly database: D1Database;
  constructor(database: D1Database) { this.database = database; }

  async subscribe(input: { id: string; signature: string; sourceId: string; sessionId: string; state: string; weight: number; plan: Record<string, unknown>; artifactPrefix?: string | null }) {
    await ensureNoviSchema(this.database);
    if (cloudPlaybackEnabled()) {
      const session = await new D1PlaybackSessionRepository(this.database).get(input.sessionId);
      if (!session || session.state !== "opening") throw new Error("The cloud playback session is not opening.");
      await ensureLocalSessionIdentity(this.database, session);
    }
    const state = normalizeWorkerState(input.state); const stamp = new Date().toISOString();
    const existing = await this.database.prepare("SELECT id FROM transcode_jobs WHERE plan_signature = ?").bind(input.signature).first<{ id: string }>();
    const durableId = existing?.id ?? input.id;
    await this.database.batch([
      this.database.prepare(`INSERT INTO transcode_jobs (id, worker_job_id, plan_signature, source_id, state, weight, plan_json, artifact_prefix, worker_heartbeat_at, started_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(plan_signature) DO UPDATE SET worker_job_id = excluded.worker_job_id, source_id = excluded.source_id, state = excluded.state, weight = excluded.weight, plan_json = excluded.plan_json, artifact_prefix = excluded.artifact_prefix, worker_heartbeat_at = excluded.worker_heartbeat_at, started_at = coalesce(transcode_jobs.started_at, excluded.started_at), completed_at = NULL, diagnostic = NULL, updated_at = excluded.updated_at`)
        .bind(transcodeJobId(durableId), transcodeJobId(input.id), input.signature, sourceId(input.sourceId), state, Math.max(1, Math.floor(input.weight)), JSON.stringify(input.plan), input.artifactPrefix ?? null, stamp, stamp, stamp, stamp),
      this.database.prepare(`INSERT INTO transcode_subscriptions (job_id, session_id, created_at, released_at) VALUES (?, ?, ?, NULL)
        ON CONFLICT(session_id) DO UPDATE SET job_id = excluded.job_id, released_at = NULL`).bind(transcodeJobId(durableId), sessionId(input.sessionId), stamp),
    ]);
    await this.refreshMetric();
    return this.getBySignature(input.signature);
  }

  async observe(signature: string, status: { id: string; state: string; diagnostic?: string | null }) {
    await ensureNoviSchema(this.database); const stamp = new Date().toISOString(); const state = normalizeWorkerState(status.state); const completed = terminal(state) ? stamp : null;
    await this.database.prepare("UPDATE transcode_jobs SET worker_job_id = ?, state = ?, diagnostic = ?, worker_heartbeat_at = ?, completed_at = coalesce(?, completed_at), updated_at = ? WHERE plan_signature = ?")
      .bind(transcodeJobId(status.id), state, sanitizeDiagnostic(status.diagnostic), stamp, completed, stamp, signature).run();
    await this.refreshMetric(); return this.getBySignature(signature);
  }

  async release(session: string) {
    await ensureNoviSchema(this.database); const stamp = new Date().toISOString();
    const row = await this.database.prepare("SELECT job_id AS jobId FROM transcode_subscriptions WHERE session_id = ? AND released_at IS NULL").bind(sessionId(session)).first<{ jobId: string }>();
    if (!row) return null;
    await this.database.prepare("UPDATE transcode_subscriptions SET released_at = ? WHERE session_id = ? AND released_at IS NULL").bind(stamp, sessionId(session)).run();
    const active = await this.database.prepare("SELECT count(*) AS count FROM transcode_subscriptions WHERE job_id = ? AND released_at IS NULL").bind(row.jobId).first<{ count: number }>();
    if (Number(active?.count ?? 0) === 0) await this.database.prepare("UPDATE transcode_jobs SET state = CASE WHEN state IN ('completed','failed','lost') THEN state ELSE 'stopped' END, completed_at = coalesce(completed_at, ?), updated_at = ? WHERE id = ?").bind(stamp, stamp, row.jobId).run();
    await this.refreshMetric(); return transcodeJobId(row.jobId);
  }

  async markLost(staleBefore: string) {
    await ensureNoviSchema(this.database); const stamp = new Date().toISOString();
    const result = await this.database.prepare("UPDATE transcode_jobs SET state = 'lost', diagnostic = 'Media worker heartbeat expired.', completed_at = ?, updated_at = ? WHERE state IN ('starting','running') AND (worker_heartbeat_at IS NULL OR worker_heartbeat_at < ?)").bind(stamp, stamp, staleBefore).run();
    await this.refreshMetric(); return Number(result.meta.changes ?? 0);
  }

  async getBySignature(signature: string) {
    await ensureNoviSchema(this.database);
    const row = await this.database.prepare(`SELECT j.id, j.worker_job_id AS workerJobId, j.plan_signature AS planSignature, j.source_id AS sourceId, j.state, j.weight, j.plan_json AS planJson, j.artifact_prefix AS artifactPrefix, j.diagnostic, j.worker_heartbeat_at AS workerHeartbeatAt, j.started_at AS startedAt, j.completed_at AS completedAt, j.created_at AS createdAt, j.updated_at AS updatedAt,
      (SELECT count(*) FROM transcode_subscriptions s WHERE s.job_id = j.id AND s.released_at IS NULL) AS subscribers FROM transcode_jobs j WHERE j.plan_signature = ?`).bind(signature).first<TranscodeRow>();
    return row ? { ...row, id: transcodeJobId(row.id), sourceId: sourceId(row.sourceId), plan: JSON.parse(row.planJson) as Record<string, unknown>, subscribers: Number(row.subscribers) } : null;
  }

  private async refreshMetric() { const row = await this.database.prepare("SELECT count(*) AS count FROM transcode_jobs WHERE state IN ('starting','running')").first<{ count: number }>(); setMetric("transcodes_active", Number(row?.count ?? 0)); }
}

function normalizeWorkerState(value: string): TranscodeState { return value === "running" || value === "completed" || value === "failed" || value === "stopped" || value === "lost" ? value : "starting"; }
function terminal(state: TranscodeState) { return state === "completed" || state === "failed" || state === "stopped" || state === "lost"; }
function sanitizeDiagnostic(value?: string | null) { return typeof value === "string" ? value.replace(/(?:https?:\/\/|file:\/\/)[^\s]+/gi, "[redacted]").slice(-2_000) : null; }
