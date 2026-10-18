import { ensureNoviSchema } from "../persistence.ts";
import { sanitizeActivityDetail, type ActivityRecord, type ActivitySeverity } from "./types.ts";

export class D1ActivityRepository {
  private readonly database: D1Database;
  constructor(database: D1Database) { this.database = database; }

  async append(record: ActivityRecord, ignoreDuplicate = false) {
    await ensureNoviSchema(this.database);
    await this.database.prepare(`INSERT INTO activity_log (id, severity, category, event_type, user_id, device_id, item_id, session_id, task_run_id, message, detail_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)${ignoreDuplicate ? " ON CONFLICT(id) DO NOTHING" : ""}`)
      .bind(record.id, record.severity, record.category, record.eventType, record.userId, record.deviceId, record.itemId, record.sessionId, record.taskRunId, record.message.slice(0, 500), record.detail ? JSON.stringify(sanitizeActivityDetail(record.detail)) : null, record.createdAt).run();
  }

  async list(filters: { severity?: ActivitySeverity; category?: string; limit?: number } = {}) {
    await ensureNoviSchema(this.database);
    const clauses: string[] = []; const bindings: unknown[] = [];
    if (filters.severity) { clauses.push("severity = ?"); bindings.push(filters.severity); }
    if (filters.category) { clauses.push("category = ?"); bindings.push(filters.category); }
    bindings.push(Math.max(1, Math.min(200, filters.limit ?? 50)));
    return (await this.database.prepare(`SELECT id, severity, category, event_type AS eventType, user_id AS userId, device_id AS deviceId, item_id AS itemId, session_id AS sessionId, task_run_id AS taskRunId, message, detail_json AS detailJson, created_at AS createdAt FROM activity_log${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT ?`).bind(...bindings).all<ActivityRecord & { detailJson: string | null }>()).results.map(({ detailJson, ...row }) => ({ ...row, detail: detailJson ? sanitizeActivityDetail(JSON.parse(detailJson)) : null }));
  }
}
