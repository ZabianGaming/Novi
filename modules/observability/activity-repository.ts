import { ensureNoviSchema } from "../persistence.ts";
import { sanitizeActivityDetail, type ActivityRecord, type ActivitySeverity } from "./types.ts";
import { activityRpc, ActivityStorageError, cloudActivityEnabled, listCloudActivity } from "./cloud-store.ts";

export interface ActivityFilters { severity?: ActivitySeverity; category?: string; sessionId?: string; userId?: string; limit?: number }

export class D1ActivityRepository {
  private readonly database?: D1Database;
  constructor(database?: D1Database) { this.database = database; }
  private local() { if (!this.database) throw new ActivityStorageError(); return this.database; }

  async append(record: ActivityRecord, ignoreDuplicate = false) {
    if (cloudActivityEnabled()) { await activityRpc("novi_append_activity", { p_record: { ...record, message: record.message.slice(0, 500), detail: sanitizeActivityDetail(record.detail) }, p_ignore_duplicate: ignoreDuplicate }); return; }
    const database = this.local();
    await ensureNoviSchema(database);
    await database.prepare(`INSERT INTO activity_log (id, severity, category, event_type, user_id, device_id, item_id, session_id, task_run_id, message, detail_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)${ignoreDuplicate ? " ON CONFLICT(id) DO NOTHING" : ""}`)
      .bind(record.id, record.severity, record.category, record.eventType, record.userId, record.deviceId, record.itemId, record.sessionId, record.taskRunId, record.message.slice(0, 500), record.detail ? JSON.stringify(sanitizeActivityDetail(record.detail)) : null, record.createdAt).run();
  }

  async list(filters: ActivityFilters = {}) {
    const limit = Number.isFinite(filters.limit) ? Math.max(1, Math.min(200, Math.trunc(filters.limit!))) : 50;
    if (cloudActivityEnabled()) return listCloudActivity({ ...filters, limit });
    const database = this.local();
    await ensureNoviSchema(database);
    const clauses: string[] = []; const bindings: unknown[] = [];
    if (filters.severity) { clauses.push("severity = ?"); bindings.push(filters.severity); }
    if (filters.category) { clauses.push("category = ?"); bindings.push(filters.category); }
    if (filters.sessionId) { clauses.push("session_id = ?"); bindings.push(filters.sessionId); }
    if (filters.userId) { clauses.push("user_id = ?"); bindings.push(filters.userId); }
    bindings.push(limit);
    return (await database.prepare(`SELECT id, severity, category, event_type AS eventType, user_id AS userId, device_id AS deviceId, item_id AS itemId, session_id AS sessionId, task_run_id AS taskRunId, message, detail_json AS detailJson, created_at AS createdAt FROM activity_log${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY created_at DESC, id LIMIT ?`).bind(...bindings).all<ActivityRecord & { detailJson: string | null }>()).results.map(({ detailJson, ...row }) => ({ ...row, detail: detailJson ? sanitizeActivityDetail(JSON.parse(detailJson)) : null }));
  }

  async appendDiagnostics(records: ActivityRecord[]) {
    if (!records.length) return 0;
    if (cloudActivityEnabled()) return activityRpc<number>("novi_append_diagnostics", { p_records: records.map(record => ({ ...record, detail: sanitizeActivityDetail(record.detail) })) });
    const database = this.local(); await ensureNoviSchema(database);
    let inserted = 0;
    for (const record of records) {
      const budget = record.category === "playback-client" ? 200 : record.category === "playback-delivery" ? 30 : 0;
      if (!budget || !record.sessionId || !record.userId) throw new Error("Invalid diagnostic scope.");
      const initial = record.category === "playback-delivery" && record.eventType.startsWith("playback.artifact.initial.");
      const result = await database.prepare(`INSERT INTO activity_log (id,severity,category,event_type,user_id,device_id,item_id,session_id,task_run_id,message,detail_json,created_at)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM activity_log WHERE session_id=? AND category=? AND user_id=?) < ?
        AND NOT EXISTS(SELECT 1 FROM activity_log WHERE id=?)
        AND (?=0 OR NOT EXISTS(SELECT 1 FROM activity_log WHERE session_id=? AND user_id=? AND event_type=?))`)
        .bind(record.id,record.severity,record.category,record.eventType,record.userId,record.deviceId,record.itemId,record.sessionId,record.taskRunId,record.message.slice(0,500),record.detail ? JSON.stringify(sanitizeActivityDetail(record.detail)) : null,record.createdAt,record.sessionId,record.category,record.userId,budget,record.id,initial ? 1 : 0,record.sessionId,record.userId,record.eventType).run();
      inserted += Number(result.meta.changes ?? 0);
    }
    return inserted;
  }

  async prune(cutoff: string) {
    if (cloudActivityEnabled()) return activityRpc<number>("novi_prune_activity", { p_cutoff: cutoff });
    const database = this.local(); await ensureNoviSchema(database);
    // Keep viewing evidence until durable history/watch-time preservation ships.
    // Unknown task associations are held conservatively, including mixed-store
    // deployments and records whose logical parent is no longer available.
    return Number((await database.prepare(`DELETE FROM activity_log WHERE created_at < ?
      AND session_id IS NULL
      AND lower(trim(category)) NOT LIKE 'playback%' AND lower(trim(category)) NOT LIKE 'transcode%'
      AND lower(trim(event_type)) NOT LIKE 'playback%' AND lower(trim(event_type)) NOT LIKE 'transcode%'
      AND (task_run_id IS NULL OR EXISTS (SELECT 1 FROM job_runs j WHERE j.id=activity_log.task_run_id
        AND lower(trim(j.task_key)) NOT LIKE 'playback%' AND lower(trim(j.task_key)) NOT LIKE 'transcode%'))`)
      .bind(cutoff).run()).meta.changes ?? 0);
  }
}
