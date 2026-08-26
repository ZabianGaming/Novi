import { ensureNoviSchema } from "../persistence.ts";

export interface DurableTaskContext { heartbeat(progress?: number, detail?: string): Promise<void> }
export interface DurableTaskOptions { taskKey: string; idempotencyKey: string; payload?: unknown; leaseMs?: number; maxAttempts?: number }

export async function runDurableTask<T>(database: D1Database, options: DurableTaskOptions, operation: (context: DurableTaskContext) => Promise<T>) {
  await ensureNoviSchema(database);
  const now = new Date(); const stamp = now.toISOString(); const id = crypto.randomUUID();
  await database.prepare("INSERT OR IGNORE INTO job_runs (id, task_key, idempotency_key, state, available_at, payload_json, created_at, updated_at) VALUES (?, ?, ?, 'queued', ?, ?, ?, ?)").bind(id, options.taskKey, options.idempotencyKey, stamp, JSON.stringify(options.payload ?? {}), stamp, stamp).run();
  const row = await database.prepare("SELECT id, state, attempts, available_at AS availableAt, heartbeat_at AS heartbeatAt FROM job_runs WHERE task_key = ? AND idempotency_key = ?").bind(options.taskKey, options.idempotencyKey).first<{ id: string; state: string; attempts: number; availableAt: string; heartbeatAt: string | null }>();
  if (!row) throw new Error("Durable task could not be persisted.");
  if (row.state === "completed" || row.state === "failed") return { executed: false as const, id: row.id, state: row.state };
  const leaseMs = options.leaseMs ?? 5 * 60_000;
  const staleBefore = new Date(now.getTime() - leaseMs).toISOString();
  if (row.availableAt > stamp || row.state === "running" && row.heartbeatAt && row.heartbeatAt >= staleBefore) return { executed: false as const, id: row.id, state: row.state };
  const token = crypto.randomUUID();
  await database.prepare("UPDATE job_runs SET claim_token = ?, state = 'running', attempts = attempts + 1, started_at = coalesce(started_at, ?), heartbeat_at = ?, updated_at = ? WHERE id = ? AND (state IN ('queued', 'retry') OR (state = 'running' AND (heartbeat_at IS NULL OR heartbeat_at < ?)))").bind(token, stamp, stamp, stamp, row.id, staleBefore).run();
  const claimed = await database.prepare("SELECT attempts FROM job_runs WHERE id = ? AND claim_token = ? AND state = 'running'").bind(row.id, token).first<{ attempts: number }>();
  if (!claimed) return { executed: false as const, id: row.id, state: "running" };
  const heartbeat = async (progress = 0, detail = "") => { const heartbeatAt = new Date().toISOString(); await database.prepare("UPDATE job_runs SET progress = ?, detail = ?, heartbeat_at = ?, updated_at = ? WHERE id = ? AND claim_token = ? AND state = 'running'").bind(Math.min(1, Math.max(0, progress)), detail.slice(0, 2_000), heartbeatAt, heartbeatAt, row.id, token).run(); };
  try {
    const value = await operation({ heartbeat }); const completedAt = new Date().toISOString();
    await database.prepare("UPDATE job_runs SET state = 'completed', progress = 1, completed_at = ?, heartbeat_at = ?, updated_at = ?, claim_token = NULL WHERE id = ? AND claim_token = ?").bind(completedAt, completedAt, completedAt, row.id, token).run();
    return { executed: true as const, id: row.id, state: "completed" as const, value };
  } catch (error) {
    const attempts = claimed.attempts; const terminal = attempts >= (options.maxAttempts ?? 5); const delay = Math.min(60 * 60_000, 5_000 * 2 ** Math.max(0, attempts - 1)); const failedAt = new Date(); const availableAt = new Date(failedAt.getTime() + delay).toISOString(); const detail = error instanceof Error ? error.message : "Durable task failed.";
    await database.prepare("UPDATE job_runs SET state = ?, available_at = ?, detail = ?, heartbeat_at = ?, completed_at = ?, updated_at = ?, claim_token = NULL WHERE id = ? AND claim_token = ?").bind(terminal ? "failed" : "retry", availableAt, detail.slice(0, 2_000), failedAt.toISOString(), terminal ? failedAt.toISOString() : null, failedAt.toISOString(), row.id, token).run();
    throw error;
  }
}
